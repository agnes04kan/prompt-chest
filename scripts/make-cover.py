"""Editorial cover using the selected title face and real product captures."""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from html import escape
import base64

root=Path(__file__).resolve().parents[1]
design=root/'docs/design'
captures=design/'captures'
font=TTFont(root/'assets/fonts/editorial-serif.woff2')
glyphs=font.getGlyphSet();cmap=font.getBestCmap();units=font['head'].unitsPerEm

def lettering(text,x,y,size,fill='#292b28',spacing=0,anchor='start'):
    scale=size/units
    advance=sum(font['hmtx'][cmap[ord(ch)]][0]*scale for ch in text)+max(0,len(text)-1)*spacing
    if anchor=='end':x-=advance
    if anchor=='middle':x-=advance/2
    parts=[]
    for ch in text:
        name=cmap[ord(ch)];pen=SVGPathPen(glyphs);glyphs[name].draw(pen)
        if path:=pen.getCommands():parts.append(f'<path d="{path}" transform="translate({x:.3f} {y:.3f}) scale({scale:.7f} {-scale:.7f})"/>')
        x+=font['hmtx'][name][0]*scale+spacing
    return f'<g fill="{fill}" role="img" aria-label="{escape(text)}">'+''.join(parts)+'</g>'

def uri(name):return 'data:image/jpeg;base64,'+base64.b64encode((captures/(name+'.jpg')).read_bytes()).decode()

svg='''<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-labelledby="cover-title cover-desc">
<title id="cover-title">词匣 · Prompt Chest</title><desc id="cover-desc">寒蝉锦书宋标题，纸白朱红的书籍扉页构图。保留装饰性英文，并展示真实词库和变量填写界面。</desc>
<defs><pattern id="paper-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#d7d8ca" stroke-opacity=".48" stroke-width=".5"/></pattern><clipPath id="library"><rect x="628" y="122" width="580" height="504" rx="8"/></clipPath><clipPath id="variable"><rect x="844" y="474" width="366" height="164" rx="6"/></clipPath><filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#424b35" flood-opacity=".10"/></filter></defs>
<rect width="1280" height="720" fill="#f7f4ec"/>
<path d="M580 0h700v720H580Z" fill="url(#paper-grid)"/>
<path d="M54 38h1172M54 674h1172" stroke="#ced2c4" stroke-width="1"/>
<path d="M573 100v534" stroke="#d7d9ce" stroke-width="1"/>
<rect x="58" y="65" width="33" height="48" rx="1" fill="#ad4935"/>
<rect x="62" y="69" width="25" height="40" fill="none" stroke="#f5dac2" stroke-width=".8"/>
'''
svg+=lettering('词',74.5,87,14,'#fff7e8',anchor='middle')+lettering('匣',74.5,104,14,'#fff7e8',anchor='middle')
svg+=lettering('PROMPT CHEST',112,86,20,'#3f493b',spacing=2.9)
svg+=lettering('A PERSONAL COLLECTION',113,109,10,'#717867',spacing=1.9)
svg+=lettering('A HOME FOR YOUR PROMPTS',1223,82,11,'#717867',spacing=1.65,anchor='end')
svg+=lettering('词匣',57,270,132,'#282d25',spacing=12)
svg+=lettering('收藏提示词，',64,343,35,'#30372c',spacing=.3)
svg+=lettering('复用你的工作方法。',64,393,35,'#30372c',spacing=.3)
svg+='''<path d="M65 432h43" stroke="#ad4935" stroke-width="3"/>
<text x="65" y="469" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="15" fill="#60695a">把反复修改的表达，留给下一次使用。</text>
<text x="65" y="504" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="13" fill="#717867">分类检索</text><path d="M129 494v12" stroke="#c4c8b7"/><text x="147" y="504" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="13" fill="#717867">变量复用</text><path d="M211 494v12" stroke="#c4c8b7"/><text x="229" y="504" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="13" fill="#717867">多步骤方法</text>
<text x="63" y="593" font-family="Georgia,serif" font-size="33" font-style="italic" fill="#53614d">Collect. Refine. Reuse.</text>
'''
svg+=lettering('WORDS WORTH KEEPING.',65,625,10,'#8b7158',spacing=2)
svg+=f'''<g transform="rotate(-1.5 920 374)"><rect x="618" y="112" width="600" height="524" rx="12" fill="#fffef9" stroke="#cad0c0" filter="url(#shadow)"/><g clip-path="url(#library)"><image x="628" y="122" width="580" height="504" href="{uri('overview-full')}"/></g></g>
<rect x="832" y="448" width="390" height="202" rx="10" fill="#fffdf7" stroke="#c2cab6" filter="url(#shadow)"/>
<path d="M850 470h353" stroke="#e0e2d6"/>
<g clip-path="url(#variable)"><image x="405" y="336" width="979" height="551" href="{uri('variables')}"/></g>
<rect x="840" y="442" width="176" height="28" rx="3" fill="#ad4935"/>
'''
svg+=lettering('FILL. COPY. REUSE.',852,460,10,'#fff8e9',spacing=1.15)
svg+=lettering('YOUR WORDS, READY FOR THE NEXT TIME.',1222,663,9,'#777e6c',spacing=1.15,anchor='end')
svg+='''<text x="58" y="699" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="10" fill="#7b8270">本地保存 · 随手复用</text>'''
svg+=lettering('PROMPT CHEST / 1.0',1224,699,10,'#7b8270',spacing=1.25,anchor='end')
svg+='</svg>'
(root/'cover.svg').write_text(svg,encoding='utf-8')
(design/'cover.html').write_text('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>词匣 · 封面</title><style>html,body{margin:0;width:1280px;height:720px;overflow:hidden}img{display:block;width:1280px;height:720px}</style></head><body><img src="../../cover.svg" alt="词匣封面：寒蝉锦书宋与中英文编辑排版"></body></html>',encoding='utf-8')
print('Created outlined editorial cover: 1280 x 720.')
