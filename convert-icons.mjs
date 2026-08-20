import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const assetsDir = './assets';

if (!fs.existsSync(assetsDir)) {
  fs.mkdirSync(assetsDir, { recursive: true });
}

const svgFile = path.join(assetsDir, 'icon.svg');

const sizes = [
  { size: 256, name: 'icon.png' },
  { size: 128, name: 'icon-128.png' },
  { size: 64, name: 'icon-64.png' },
  { size: 32, name: 'icon-32.png' },
];

async function convertIcons() {
  try {
    console.log('Converting SVG to PNG icons...');

    const svgBuffer = fs.readFileSync(svgFile);

    for (const { size, name } of sizes) {
      const outputPath = path.join(assetsDir, name);
      await sharp(svgBuffer, { density: 300 })
        .png()
        .resize(size, size, { fit: 'contain', background: { r: 240, g: 244, b: 248 } })
        .toFile(outputPath);
      console.log(`✓ Created ${name} (${size}x${size})`);
    }

    console.log('\n✅ Icon conversion complete!');
    console.log('\nGenerated files:');
    console.log('  - assets/icon.png (256x256) - Used by Electron and Windows');
    console.log('  - assets/icon-128.png - Alternative resolution');
    console.log('  - assets/icon-64.png - Alternative resolution');
    console.log('  - assets/icon-32.png - Alternative resolution');
    
    const iconPath = path.join(assetsDir, 'icon.png');
    if (fs.existsSync(iconPath)) {
      const stats = fs.statSync(iconPath);
      console.log(`\nIcon ready for use (${stats.size} bytes)`);
    }
  } catch (error) {
    console.error('Error converting icons:', error);
    process.exit(1);
  }
}

convertIcons();
