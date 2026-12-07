import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const inputPath = path.join(__dirname, 'images/logo6_original.png');
const outputDir = path.join(__dirname, '../diskraptor.com/assets/press');
const outputDirMain = path.join(__dirname, '../diskraptor.com/assets');

async function processLogo() {
  try {
    // Ensure output directories exist
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    if (!fs.existsSync(outputDirMain)) {
      fs.mkdirSync(outputDirMain, { recursive: true });
    }

    const image = sharp(inputPath);
    const metadata = await image.metadata();
    console.log('Original logo:', metadata.width, 'x', metadata.height);

    // Create square version (center crop)
    const size = Math.min(metadata.width, metadata.height);
    const square = await image
      .resize(size, size, {
        fit: 'cover',
        position: 'center'
      })
      .png()
      .toBuffer();
    
    // Save square original
    const squarePath = path.join(outputDir, 'logo-square.png');
    await sharp(square).toFile(squarePath);
    console.log('Saved square logo:', squarePath);

    // Generate required sizes from square
    const sizes = [
      { width: 256, height: 256, name: 'head-256.png' },
      { width: 512, height: 512, name: 'head-512.png' },
      { width: 128, height: 128, name: 'press/logo-128.png' },
      { width: 256, height: 256, name: 'press/logo-256.png' },
      { width: 512, height: 512, name: 'press/logo-512.png' },
      { width: 120, height: 120, name: 'press/founder-120.png' },
    ];

    for (const s of sizes) {
      const outPath = path.join(__dirname, '../diskraptor.com/assets', s.name);
      await sharp(square)
        .resize(s.width, s.height, { fit: 'cover', position: 'center' })
        .png()
        .toFile(outPath);
      console.log(`Generated ${s.name} (${s.width}x${s.height})`);
    }

    // Also create SVG wrappers around the PNG data URI
    const base64 = square.toString('base64');
    const dataUri = `data:image/png;base64,${base64}`;
    
    const svgTemplate = (w, h) => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <image href="${dataUri}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>
</svg>`;

    fs.writeFileSync(path.join(outputDirMain, 'head-256.svg'), svgTemplate(256, 256));
    fs.writeFileSync(path.join(outputDirMain, 'head-512.svg'), svgTemplate(512, 512));
    fs.writeFileSync(path.join(outputDir, 'logo-square.svg'), svgTemplate(size, size));
    fs.writeFileSync(path.join(outputDir, 'founder.svg'), svgTemplate(256, 256));
    
    console.log('All SVG wrappers created');
    console.log('Done!');
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
}

processLogo();
