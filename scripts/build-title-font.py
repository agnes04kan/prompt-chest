"""Build the offline display face from the official ChillJinshuSong Medium OTF.
Maintainer dependencies: fontTools and Brotli. No system font installation.
"""
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
import argparse,json,hashlib,shutil

root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser()
parser.add_argument('--source',required=True,type=Path)
parser.add_argument('--license',required=True,type=Path)
args=parser.parse_args()
out=root/'assets/fonts'
out.mkdir(parents=True,exist_ok=True)
files=[*root.glob('src/*'),*root.glob('scripts/*.py'),*root.glob('data/examples.json')]
text=''.join(p.read_text(encoding='utf-8-sig') for p in files if p.is_file())
text+='词匣收藏提示词，复用你的工作方法。你的私人提示词书架把反复修改的表达，留给下一次使用。分类检索变量复用多步骤方法A HOME FOR YOUR PROMPTS PROMPT CHEST Collect. Refine. Reuse. A PERSONAL COLLECTION WORDS METHODS KEEP'
font=TTFont(args.source)
required=set('词匣收藏提示词，复用你的工作方法。你的私人提示词书架把反复修改的表达，留给下一次使用。')
if missing:=required-set(map(chr,font.getBestCmap())):raise ValueError('Missing fixed title glyphs: '+''.join(missing))
opts=subset.Options();opts.flavor='woff2';opts.name_IDs=['*'];opts.name_languages=['*'];opts.layout_features=['*'];opts.recalc_bounds=True
sub=subset.Subsetter(options=opts);sub.populate(text=text);sub.subset(font)
family='PromptChestEditorialSerif'
names={1:family,2:'Medium',3:family+'-1.700-Preview',4:family+' Medium',6:family+'-Medium',16:family,17:'Medium'}
for record in font['name'].names:
    if record.nameID in names:record.string=names[record.nameID].encode(record.getEncoding(),errors='replace')
if 'CFF ' in font:
    cff=font['CFF '].cff;cff.fontNames=[family+'-Medium'];cff.topDictIndex[0].FullName=family+' Medium';cff.topDictIndex[0].FamilyName=family
font.flavor='woff2';font.save(out/'editorial-serif.woff2')
shutil.copyfile(args.license,out/'OFL-ChillJinshuSong.txt')
report={'family':family,'originalFamily':'ChillJinshuSong Medium','originalVersion':'1.700','source':'https://github.com/Warren2060/ChillJinshuSong','originalSha256':hashlib.sha256(args.source.read_bytes()).hexdigest(),'subsetSha256':hashlib.sha256((out/'editorial-serif.woff2').read_bytes()).hexdigest(),'subsetBytes':(out/'editorial-serif.woff2').stat().st_size,'glyphs':len(font.getBestCmap()),'purpose':'Fixed product branding and editorial headings; body copy uses system sans-serif fonts.'}
(out/'font-source.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(report,ensure_ascii=False))
