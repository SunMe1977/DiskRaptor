//! Bounded external-process execution and guarded thread spawning.
//!
//! Every external helper (package managers, powershell, tmux/sparkle tooling)
//! used to run via `.output()`/`.status()` with no ceiling: a hung helper
//! wedged the calling command (and, in the worst case, the whole UI thread
//! pool slot) forever. `run_bounded_output`/`run_bounded_status` enforce a
//! deadline, kill the child on expiry, and drain stdout/stderr on reader
//! threads so a chatty child cannot deadlock on a full pipe buffer.
use std::io::{self, Read};
use std::process::{Command, ExitStatus, Output, Stdio};
use std::time::{Duration, Instant};

/// How often the supervisor polls a running child for exit/deadline.
const POLL_INTERVAL: Duration = Duration::from_millis(10);

fn spawn_side(cmd: &str, args: &[&str], envs: &[(&str, &str)]) -> io::Result<std::process::Child> {
    let mut command = Command::new(cmd);
    command
        .args(args)
        .envs(envs.iter().copied())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn()
}

fn spawn_reader<R: Read + Send + 'static>(mut reader: R) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = reader.read_to_end(&mut buf);
        buf
    })
}

/// Run `cmd args` capturing stdout/stderr, killing it after `timeout`.
/// Returns `None` on spawn failure or timeout — callers already treat
/// `None` as "helper unavailable", so a timeout degrades identically.
pub(crate) fn run_bounded_output(
    cmd: &str,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Duration,
) -> Option<Output> {
    let mut child = spawn_side(cmd, args, envs).ok()?;
    let stdout_reader = child.stdout.take().map(spawn_reader);
    let stderr_reader = child.stderr.take().map(spawn_reader);
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(POLL_INTERVAL);
            }
            Err(_) => {
                let _ = child.kill();
                return None;
            }
        }
    };
    let stdout = stdout_reader
        .map(|h| h.join().unwrap_or_default())
        .unwrap_or_default();
    let stderr = stderr_reader
        .map(|h| h.join().unwrap_or_default())
        .unwrap_or_default();
    Some(Output {
        status,
        stdout,
        stderr,
    })
}

/// Bounded variant returning the raw `ExitStatus` (for installers/uninstallers
/// whose output is discarded). Times out after `timeout` with an
/// `io::ErrorKind::TimedOut` error, after killing the child.
#[allow(dead_code)] // exercised by unit tests; not yet used in production paths
pub(crate) fn run_bounded_status(
    cmd: &str,
    args: &[&str],
    timeout: Duration,
) -> io::Result<ExitStatus> {
    let mut child = spawn_side(cmd, args, &[])?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait()? {
            Some(status) => return Ok(status),
            None => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(io::Error::new(
                        io::ErrorKind::TimedOut,
                        format!("{cmd} timed out"),
                    ));
                }
                std::thread::sleep(POLL_INTERVAL);
            }
        }
    }
}

/// Spawn a named thread whose panics are caught and logged instead of dying
/// silently (which previously made background loops vanish without a trace).
pub(crate) fn spawn_guarded<F>(name: &str, f: F) -> io::Result<std::thread::JoinHandle<()>>
where
    F: FnOnce() + Send + 'static,
{
    let thread_name = name.to_string();
    std::thread::Builder::new()
        .name(thread_name.clone())
        .spawn(move || {
            if let Err(payload) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
                let msg = if let Some(s) = payload.downcast_ref::<&str>() {
                    (*s).to_string()
                } else if let Some(s) = payload.downcast_ref::<String>() {
                    s.clone()
                } else {
                    "unknown panic".to_string()
                };
                tracing::error!(thread = %thread_name, panic = %msg, "background thread panicked");
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_output_missing_binary_is_none() {
        assert!(run_bounded_output(
            "diskraptor-definitely-not-a-real-binary-xyz",
            &[],
            &[],
            Duration::from_secs(5)
        )
        .is_none());
    }

    #[cfg(unix)]
    #[test]
    fn bounded_output_captures_stdout() {
        let out = run_bounded_output("echo", &["hello-proc"], &[], Duration::from_secs(5))
            .expect("echo runs");
        assert!(out.status.success());
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "hello-proc");
    }

    #[cfg(windows)]
    #[test]
    fn bounded_output_captures_stdout() {
        let out = run_bounded_output(
            "cmd",
            &["/C", "echo hello-proc"],
            &[],
            Duration::from_secs(5),
        )
        .expect("cmd runs");
        assert!(out.status.success());
        assert!(String::from_utf8_lossy(&out.stdout).contains("hello-proc"));
    }

    #[cfg(unix)]
    #[test]
    fn bounded_output_times_out_and_kills() {
        let started = Instant::now();
        let out = run_bounded_output("sleep", &["30"], &[], Duration::from_millis(200));
        assert!(out.is_none(), "sleeper must be killed at the deadline");
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "deadline was not enforced"
        );
    }

    #[cfg(unix)]
    #[test]
    fn bounded_status_times_out() {
        let err = run_bounded_status("sleep", &["30"], Duration::from_millis(200))
            .expect_err("must time out");
        assert_eq!(err.kind(), io::ErrorKind::TimedOut);
    }
}
