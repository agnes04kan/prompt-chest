"""Encode browser-exported artwork as PNG and the real operation sequence as GIF.
Requires Pillow for maintainers only; the distributed app has no Python dependency.
"""
from pathlib import Path
import json
from PIL import Image

root=Path(__file__).resolve().parents[1]
design=root/'docs/design'
assets=root/'docs/assets'
spec=json.loads((design/'artboards.json').read_text(encoding='utf-8'))
for name in ['cover',*spec['figures']]:
    src=Image.open(design/(name+'-export.jpg')).convert('RGB')
    src.save(assets/(name+'.png'),optimize=True)
frames=[Image.open(design/(name+'-export.jpg')).convert('RGB') for name in spec['motion']]
if len({frame.size for frame in frames})!=1:
    raise ValueError('Motion exports must have identical dimensions')
width,height=frames[0].size
# Derive one common palette to prevent the paper color from flickering.
palette_sheet=Image.new('RGB',(width,len(frames)*height))
for i,frame in enumerate(frames):palette_sheet.paste(frame,(0,i*height))
palette=palette_sheet.quantize(colors=256)
encoded=[frame.quantize(palette=palette,dither=Image.Dither.NONE) for frame in frames]
encoded[0].save(assets/'demo.gif',save_all=True,append_images=encoded[1:],duration=spec['frameDurationsMs'],loop=0,disposal=2,optimize=True)
frames[0].save(assets/'demo-poster.png',optimize=True)
frames[0].save(assets/'demo.webp',save_all=True,append_images=frames[1:],duration=spec['frameDurationsMs'],loop=0,quality=88,method=6)
with Image.open(assets/'demo.gif') as animation:
    duration=0
    for index in range(animation.n_frames):animation.seek(index);duration+=animation.info.get('duration',0)
    print(f'GIF: {animation.n_frames} real operation stages, {width} x {height}, {duration/1000:.1f}s, {(assets/"demo.gif").stat().st_size:,} bytes')
print('Exported cover and six tutorial PNGs, GIF, animated WebP, and static poster.')
