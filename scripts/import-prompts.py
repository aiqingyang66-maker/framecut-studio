"""Import verified Edigent 2.0.7 static sections. Usage: python scripts/import-prompts.py <outputs folder>."""
from pathlib import Path
import hashlib,json,re,sys
out=Path(sys.argv[1]); audit=out/'Edigent-2.0.7-Prompt-Audit-v14'; dest=Path(__file__).resolve().parents[1]/'src/main/prompts'
dest.mkdir(parents=True,exist_ok=True)
def read(p):return p.read_text(encoding='utf-8-sig')
def sha(b):return hashlib.sha256(b).hexdigest()
sources={}
def source(p):
 sources[str(p.relative_to(out)).replace(chr(92),'/')]=sha(p.read_bytes());return read(p)
main=source(out/'Edigent-Main-System-Prompt-Fragments.md')
blocks=dict((k,v.strip()) for k,v in re.findall(r'^## 核心第 (\d+) 行\s*\n([\s\S]*?)(?=^## 核心第 |\Z)',main,re.M))
assert len(blocks)==10 and blocks['189396'].startswith('你是 Edigent')
guides={}
for p in sorted((audit/'embedded-editorial-guides').glob('*.md')):
 if p.stem!='README':guides[p.stem]=source(p).strip()
assert len(guides)==14
ref=source(audit/'Edigent-Reference-Video-Prompts.md')
reference=ref[ref.index('请认真看参考视频'):ref.index('## 前端发给')].strip()
supp=source(audit/'Edigent-AI-Supplemental-Prompts.md')
role='\n'.join(l[2:] for l in supp.split('## 1. 子助手角色模板')[1].split('## 2. Agent')[0].splitlines() if l.startswith('> '))
turn=source(audit/'Edigent-Turn-Prompt-Fragments.md')
assert '用户没有选中图层。' in turn and '## 用户现在说' in turn
cap=source(audit/'Main-Prompt-Opening-and-Model-Capabilities.md')
def tail(prefix):return next(l.split(prefix,1)[1] for l in cap.splitlines() if l.startswith(prefix))
data=dict(version='Edigent 2.0.7',sources=sources,main=blocks,guides=guides,reference=reference,subagent=role,
 turn=dict(noSelection='用户没有选中图层。',request='## 用户现在说'),
 capability=dict(images=tail('- 支持图片：'),noImages=tail('- 不支持图片：'),noVideo=tail('- 不支持直接视频输入：')))
(dest/'edigent.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print('imported',len(blocks),'core fragments,',len(guides),'guides,',len(sources),'source hashes')
