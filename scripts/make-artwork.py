"""Prepare editable HTML/SVG artboards using real, public demonstration captures.

Run after capturing the app into docs/design/captures. Raster exports are made
in the browser; this script never fabricates UI screenshots.
"""
from pathlib import Path
from html import escape
import base64, json, subprocess, sys

root=Path(__file__).resolve().parents[1]
design=root/'docs/design'
captures=design/'captures'
assets=root/'docs/assets'
assets.mkdir(exist_ok=True,parents=True)
version=(root/'VERSION').read_text().strip()
font_css="@font-face{font-family:PromptChestEditorialSerif;src:url(data:font/woff2;base64,"+base64.b64encode((root/'assets/fonts/editorial-serif.woff2').read_bytes()).decode()+") format('woff2');font-weight:500;font-style:normal;font-display:block}"
css='''
*{box-sizing:border-box}html,body{margin:0;background:#f7f4ec;color:#292b28;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif}body{width:1280px}main{width:1280px;padding:44px;position:relative;overflow:hidden}.mast{display:flex;align-items:center;gap:12px;margin-bottom:22px}.seal{background:#ad4935;color:#fff5e7;font:500 20px/1.2 PromptChestEditorialSerif,serif;padding:6px 9px;border:3px double #e8c5b3}.mast span{font-size:13px;letter-spacing:2px;color:#7b5143}.edition{margin-left:auto;color:#687065!important;font-size:12px!important;letter-spacing:1px!important}h1{font:500 37px/1.5 PromptChestEditorialSerif,serif;font-synthesis:none;letter-spacing:1px;margin:0 0 8px}p{font-size:16px;line-height:1.85;color:#60685f;margin:0}.frame{margin-top:26px;border:1px solid #cfd5c9;border-radius:12px;overflow:hidden;box-shadow:0 10px 24px #2936260a;background:#fffefb}.frame img{display:block;width:100%;height:auto}.notes{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:24px}.note{border-top:2px solid #c6cabc;padding-top:13px}.note b{display:block;font-size:17px;margin-bottom:6px}.note p{font-size:14px}.note em{font-style:normal;font-size:12px;letter-spacing:1px;color:#ad4935;display:block;margin-bottom:6px}.foot{font-size:12px;color:#697268;margin-top:24px;display:flex;justify-content:space-between;border-top:1px solid #d9ddd1;padding-top:16px}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:26px}.step{padding:25px;background:#fffefb;border:1px solid #d8dbd0;border-radius:10px;min-height:240px}.step .num{font:italic 36px Georgia,serif;color:#ad4935}.step h2{font-size:22px;margin:10px 0}.step p{font-size:15px}.file{font-family:Consolas,"Microsoft YaHei",monospace;font-size:14px;padding:9px 12px;background:#edf0e9;border-radius:5px;margin-top:15px}.pill{display:inline-block;padding:4px 10px;border-radius:4px;background:#e3ebef;color:#345d72;font-size:13px;margin-top:12px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:26px}.data-card{border:1px solid #d8dbd0;border-radius:10px;padding:24px;background:#fffefb}.data-card h2{font:500 22px PromptChestEditorialSerif,serif;margin:0 0 15px}.data-card p{font-size:15px}.data-card code{display:block;font:14px/1.9 Consolas,"Microsoft YaHei",monospace;background:#edf0e9;padding:12px;margin-top:14px;white-space:pre-wrap}.footer-crop{height:115px;position:relative;overflow:hidden;margin-top:26px;border:1px solid #d8dbd0;border-radius:9px;background:white}.footer-crop img{position:absolute;width:1192px;left:0;bottom:0}.caption{font-size:13px;color:#697268;margin-top:9px}.motion{height:856px;padding:30px 40px}.motion .mast{margin-bottom:8px}.motion h1{font:500 28px/1.5 PromptChestEditorialSerif,serif;letter-spacing:0}.motion p{font-size:15px}.motion .frame{margin-top:18px}.motion .frame img{height:675px;object-fit:contain;background:#f7f4ec}.progress{position:absolute;bottom:14px;left:40px;right:40px;height:4px;background:#dddccf;border-radius:2px}.progress span{display:block;height:100%;background:#ad4935;border-radius:2px}
'''
css=font_css+css

def header(label):
    return f'<div class="mast"><b class="seal">词<br>匣</b><span>PROMPT CHEST · {label}</span><span class="edition">1.0 · 使用指南</span></div>'
def page(name,title,desc,body,label='使用图解',extra=''):
    html=f'<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><title>{escape(title)}</title><style>{css}{extra}</style></head><body><main>{header(label)}<h1>{title}</h1><p>{desc}</p>{body}<div class="foot"><span>词匣 · 收藏提示词，复用工作方法。</span><span>仅使用演示内容 · 图像对应 {version}</span></div></main></body></html>'
    (design/(name+'.html')).write_text(html,encoding='utf-8')
def frame(name):return f'<div class="frame"><img src="captures/{name}.jpg" alt="词匣真实界面截图"></div>'
def notes(values):return '<div class="notes">'+''.join(f'<div class="note"><em>{n}</em><b>{title}</b><p>{text}</p></div>' for n,title,text in values)+'</div>'

page('01-overview','把常用表达，整理成自己的书架。','分类、标签与正文一起检索。6 条 Entry、2 个 Workflow，先试用，再建立自己的收藏。',frame('overview-full')+notes([('分类','按使用场景整理','一级分类组织书架，二级分类说明用途。'),('高亮','找到值得复用的内容','颜色可提示手动高亮、使用频率或同名新旧版本。'),('数据入口','Save · Backup · Clear','下载快照、恢复数据和分享程序，按需要下载、恢复或分享。')]))
page('02-start','从完整解压，到第一次使用。','Windows 便携版启动图解；下面的界面是首次使用指南的真实截图。','''<div class="steps"><div class="step"><span class="num">01</span><h2>完整解压 ZIP</h2><p>右键选择「全部解压缩」，放到可写文件夹；保持内部结构完整。</p><div class="file">PromptChest/<br>├ app.html<br>├ server.ps1<br>└ data/</div></div><div class="step"><span class="num">02</span><h2>双击启动文件</h2><p>双击 CMD 启动；保持命令窗口打开，通过页面 Exit 退出。</p><div class="file">启动词匣.cmd</div></div><div class="step"><span class="num">03</span><h2>打开示例，填入变量</h2><p>浏览器打开后，先试用会议纪要。退出服务请点击底部 Exit。</p><span class="pill">无需模型 API Key</span></div></div>'''+frame('guide'))
page('03-variables','换内容，不必每次改原文。','填写本次的会议记录，复制时替换占位符。你的收藏继续保留原文。',frame('variables')+notes([('01 · 打开','点击「填写变量」','也可以直接点击正文中带下划线的 {{会议记录}}。'),('02 · 填写','放入本次使用的内容','填写数量会从 0/1 变为 1/1。留空会保留占位符。'),('03 · 复制','带到你习惯的 AI 工具','复制结果包含已替换文本；词匣本身不会调用模型。')]))
page('04-workflow','把一项任务，留成可复用的步骤。','从起草到检查，逐步填写和复制。Workflow 是手动使用的方法集合。',frame('workflow')+notes([('01 · 起草','按步骤目录切换','左侧选择当前步骤，右侧查看对应提示词。'),('02 · 检查','手动带入上一步结果','将 AI 生成的初稿，填入第二步的「通知初稿」。'),('03 · 复用','调整自己的方法','可从 Entry 添加独立副本，也能新增、排序和编辑步骤。')]))
page('05-compare','看清这次修改，究竟好在哪里。','选择两张同类型卡片，查看正文与元数据的只读差异。',frame('compare')+notes([('01 · 选择','顶部对比图标','先进入选择模式，再选择两条 Entry 或两条 Workflow。'),('02 · 对照','早版在左，新版在右','红色提示删改，绿色提示新增；默认同步滚动。'),('03 · 决定','原有记录保持完整','只读对比不编辑、不合并、不删除任何卡片。')]))
page('06-backup','留好自己的数据，也分享干净的工具。','选择适合的保存、恢复或分享方式。使用 Exit 结束本地服务。','''<div class="steps"><div class="step"><span class="num">Save ↗</span><h2>保存可带走的快照</h2><p>下载 HTML：页面与当前收藏。<br>下载 ZIP：程序、词库、历史备份及目录中的普通文件。</p><span class="pill">完整 ZIP 用于自用迁移</span></div><div class="step"><span class="num">Backup ↗</span><h2>恢复或合并词库</h2><p>导出 JSON：留下当前数据。<br>导入 JSON：确认后替换。<br>合并 DATA：保留不同内容。</p><span class="pill">导入前先导出当前副本</span></div><div class="step"><span class="num">Clear ↗</span><h2>分享工具给其他人</h2><p>「分享给其他人」使用固定清单打包程序、指南和示例；不包含个人词库、历史或运行状态。</p><span class="pill">也可清理痕迹与导出空白模版</span></div></div><div class="pair"><div class="data-card"><h2>便携版 · 自动写入文件</h2><p>在编辑页点击保存，等待底部显示「已自动保存到文件」。仅关闭标签页不会停止服务；退出请用 Exit。</p><code>data/prompts.json  个人词库<br>backups/           写入前的版本</code></div><div class="data-card"><h2>独立 HTML · 需要下载留档</h2><p>修改暂存当前浏览器。使用 Save 再下载 HTML，才能形成新的文件备份。ZIP 和分享打包需要本地服务。</p><code>编辑并保存 → 浏览器暂存<br>Save → 下载 HTML → 文件快照</code></div></div><div class="footer-crop"><img src="captures/overview-full.jpg" alt="页面底部入口"></div><p class="caption">实际界面底部入口 · 独立 HTML 模式下 Exit 隐藏。</p>''')

subprocess.run([sys.executable,str(root/'scripts/make-cover.py')],check=True)

story=[('search-typing','01 · 搜索一条常用提示词','在底部搜索框输入「会议」，从收藏里快速找到内容。'),('search','01 · 搜索一条常用提示词','在底部搜索框输入「会议」，从收藏里快速找到内容。'),('reader','02 · 打开收藏，查看原文','正文中的 {{会议记录}} 是下次可以重复使用的变量。'),('variables-empty','03 · 点击「填写变量」','展开输入面板，准备填入本次会议记录。'),('variables-typing','03 · 填入这一次的内容','先填入会议背景，再补充结论、负责人和时间。'),('variables','03 · 填入这一次的内容','变量状态变为 1/1；收藏原文仍保留占位符。'),('copied','04 · 点击复制，带到 AI 工具','复制时替换已填写的变量；收藏原文继续保留占位符。')]
for i,(capture,title,desc) in enumerate(story,1):
    body=f'<main class="motion">{header("操作演示")}<h1>{title}</h1><p>{desc}</p>{frame(capture)}<div class="progress"><span style="width:{i*12.5}%"></span></div></main>'
    (design/f'motion-{i:02}.html').write_text(f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>{title}</title><style>{css}.motion{{height:960px}}</style></head><body>{body}</body></html>',encoding='utf-8')
proof=captures/'clipboard-proof.json'
if proof.exists():
    text=escape(json.loads(proof.read_text(encoding='utf-8'))['text'])
    body=f'<main class="motion">{header("复制结果")}<h1>05 · 这是实际粘贴得到的文本。</h1><p>会议记录已替换为本次输入；收藏中的提示词仍可在下次复用。</p><div class="result"><span>从本次实测粘贴取得 · 演示内容</span><pre>{text}</pre></div><div class="progress"><span style="width:100%"></span></div></main>'
    (design/'motion-08.html').write_text(f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>复制结果</title><style>{css}.motion{{height:960px}}.result{{margin-top:24px;background:#fffefb;border:1px solid #ced7c6;border-radius:12px;padding:26px 32px}}.result span{{font-size:13px;color:#4c6b49}}.result pre{{font:18px/1.85 "Microsoft YaHei",sans-serif;white-space:pre-wrap;color:#292b28;margin:20px 0 0}}</style></head><body>{body}</body></html>',encoding='utf-8')
(design/'artboards.json').write_text(json.dumps({'width':1280,'coverHeight':720,'motionHeight':960,'figures':['01-overview','02-start','03-variables','04-workflow','05-compare','06-backup'],'motion':[f'motion-{i:02}' for i in range(1,9)],'frameDurationsMs':[1100,2500,2500,1600,1000,4500,2500,5000]},ensure_ascii=False,indent=2),encoding='utf-8')
print('Prepared cover.svg, 6 tutorial artboards and 8 motion artboards.')
