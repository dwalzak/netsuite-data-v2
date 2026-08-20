#!/usr/bin/env python3

import os
from PIL import Image

assets_dir = "./assets"
png_file = os.path.join(assets_dir, "icon.png")
ico_file = os.path.join(assets_dir, "icon.ico")

if not os.path.exists(png_file):
    print(f"Error: {png_file} not found")
    exit(1)

try:
    print(f"Converting {png_file} to ICO format...")
    
    img = Image.open(png_file)
    
    sizes = [(256, 256), (128, 128), (64, 64), (32, 32), (16, 16)]
    
    icon_images = []
    for size in sizes:
        resized = img.resize(size, Image.Resampling.LANCZOS)
        icon_images.append(resized)
    
    icon_images[0].save(
        ico_file,
        format='ICO',
        sizes=sizes
    )
    
    print(f"Created {ico_file}")
    file_size = os.path.getsize(ico_file)
    print(f"  Icon file size: {file_size} bytes")
    print("Icon conversion complete!")
    
except Exception as e:
    print(f"Error: {e}")
    exit(1)
