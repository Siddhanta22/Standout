import json,datetime
K='/_blob/17a21d315e030e30fca2574276506f1d';T='/_blob/ff7a9f1d9abb9fd01cb5e2cf86b06335'
FONT='<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&amp;display=swap">'
FF="font-family: 'Schibsted Grotesk', system-ui, sans-serif; color: #10141c"
BTN='font: inherit; font-weight: 600; font-size: 15px; min-height: 44px; padding: 0 18px; border-radius: 10px; cursor: pointer; '
PRI=BTN+'background: #10141c; color: #ffffff; border: 1px solid #10141c'
SEC=BTN+'background: #ffffff; color: #10141c; border: 1px solid #b9c3d1'
LNK='font: inherit; font-weight: 600; font-size: 15px; min-height: 44px; padding: 0 6px; background: none; border: 0; color: #10141c; text-decoration: underline; text-underline-offset: 4px; cursor: pointer'
CARD='background: #ffffff; border: 1px solid #d3dae4; border-radius: 16px; '
MUT='color: #525c6c; '
def page(title,body,script,w,h,props=None):
    p=dict(props or {}); p['$preview']={'width':w,'height':h}
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{FONT}
<style>
body{{margin:0}}
</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{json.dumps(p).replace("'","&#39;")}'>
{script}
</script>
</body>
</html>
'''
EMPTY='class Component extends DCLogic {\n  renderVals() { return {}; }\n}'
def btn(label,fn,st=SEC,extra=''): return f'<button type="button" onClick="{{{{ {fn} }}}}" style="{st}"{extra}>{label}</button>'
def sif(c,b): return f'<sc-if value="{{{{ {c} }}}}" hint-placeholder-val="{{{{ false }}}}">\n{b}\n</sc-if>'
def reasons(xs): return '<ul style="margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 16px; line-height: 1.45">'+''.join(f'<li>{x}</li>' for x in xs)+'</ul>'
def shot(src,alt): return f'<img src="{src}" alt="{alt}" style="display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; object-position: top; border-radius: 10px; border: 1px solid #d3dae4">'
def tag(name,bg): return f'<span style="display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600"><span aria-hidden="true" style="width: 14px; height: 14px; border-radius: 50%; background: {bg}"></span>{name}</span>'
OR,BL='#ff8a3d','#3d6bff'
ALTK="Kitty, Claude's expense splitter, with four friends and their balances";ALTT="TripTab, Codex's expense splitter, with a camper van illustration and three expenses"
import os
RUN=os.path.expanduser('~/both-agents/runs/2026-12-27T17-16-39-59b2/')
def files(folder,items):
    out=[]
    for n,note in items:
        L=open(RUN+folder+'/'+n).read().split('\n')
        if L[-1]=='': L.pop()
        show=[(l if len(l)<=110 else l[:107]+'...') for l in L[:18]]
        out.append(dict(name=n,note=note,add=len(L),cut=0,total=len(L),lines=[['+',l] for l in show]))
    return out
SAMPLE={'Claude':files('fae07c27',[('money.js','Splitting, rounding and settling up'),('app.js','The interface and saving'),('index.html','The page'),('styles.css','Colours and layout'),('test/money.test.js','Tests for the money calculations'),('README.md','How it works'),('package.json','Lets you run the tests')]),
'Codex':files('4a741b30',[('money.js','Splitting, rounding and settling up'),('app.js','The interface and saving'),('index.html','The page'),('style.css','Colours and layout'),('trip.svg','The camper van picture'),('money.test.js','Tests for the money calculations'),('package.json','Lets you run the tests')]),
'edit':[dict(name='styles.css',note='Adds the dark colours',add=6,cut=1,total=9,lines=[[' ',':root {'],[' ','  --page: #e9f0fb;'],['-','  color-scheme: light;'],['+','  color-scheme: light dark;'],[' ','}'],['+','@media (prefers-color-scheme: dark) {'],['+','  :root {'],['+','    --page: #14172b;'],['+','  }'],['+','}']])]}
SAMPLE['edit'][0]['total']=len(SAMPLE['edit'][0]['lines'])
CODE=json.dumps(SAMPLE,ensure_ascii=False).replace('<','\\u003c').replace('{{','{\\u007b')
MONO="font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace; "
selector='''<div role="group" aria-label="Who should build it?" style="display: inline-flex; padding: 4px; gap: 4px; background: #e6ebf2; border-radius: 12px">
<sc-for list="{{ modes }}" as="m" hint-placeholder-count="3"><button type="button" onClick="{{ m.pick }}" aria-pressed="{{ m.on }}" style="font: inherit; font-size: 15px; font-weight: 600; min-height: 44px; padding: 0 16px; border: 0; border-radius: 9px; cursor: pointer; color: #10141c; background: {{ m.bg }}">{{ m.label }}</button></sc-for>
</div>'''
def composer(label,ph,send,rows): return f'''<div style="{CARD}padding: 20px; display: flex; flex-direction: column; gap: 14px">
<label for="ask" style="font-size: 15px; font-weight: 600">{label}</label>
<textarea id="ask" rows="{rows}" value="{{{{ text }}}}" onChange="{{{{ type }}}}" placeholder="{ph}" style="font: inherit; font-size: 17px; line-height: 1.5; width: 100%; box-sizing: border-box; padding: 0; border: 0; resize: vertical; color: #10141c; background: #ffffff"></textarea>
<div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between">
{selector}
{btn(send,'build',PRI)}
</div>
<p aria-live="polite" style="margin: 0; font-size: 14px; {MUT}">{{{{ hint }}}}</p>
</div>'''
request=f'<p style="margin: 0; align-self: flex-end; max-width: 560px; padding: 12px 16px; background: #dfe5ee; border-radius: 14px; font-size: 16px; line-height: 1.45">{{{{ asked }}}}</p>'
other=f'''<div style="{CARD}padding: 20px; display: flex; flex-wrap: wrap; gap: 20px; align-items: center">
<div style="flex: 1 1 220px">{shot(T,ALTT)}</div>
<div style="flex: 2 1 300px; display: flex; flex-direction: column; gap: 10px">
{tag("Codex's version",BL)}
<p style="margin: 0; font-size: 16px; line-height: 1.45">Simpler, with a travel illustration. Friends can't be renamed or removed.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Use this instead','useCodex')}{btn('Open it','openIt',LNK)}{btn('See code changes','codeCodex',LNK)}</div>
</div></div>'''
home=f'''<div style="display: flex; flex-direction: column; gap: 28px; padding-top: clamp(24px, 9vw, 110px)">
<h1 style="margin: 0; font-size: clamp(34px, 5vw, 54px); line-height: 1.05; letter-spacing: -0.03em; font-weight: 700; max-width: 640px">Two agents build it. You get the best one.</h1>
{composer('What should we build?','Describe a feature, a fix, or paste a spec','Build it',3)}
</div>'''
building=f'''{request}
<div style="{CARD}padding: 28px; display: flex; flex-direction: column; gap: 24px">
<div style="display: flex; flex-wrap: wrap; align-items: center; gap: 24px">
<div aria-hidden="true" style="position: relative; width: 190px; height: 84px; flex: none">
<sc-for list="{{{{ lanes }}}}" as="l" hint-placeholder-count="2"><span style="position: absolute; top: 0; left: {{{{ l.x }}}}; width: 84px; height: 84px; border-radius: 50%; background: {{{{ l.color }}}}; mix-blend-mode: multiply"></span></sc-for>
</div>
<div style="flex: 1 1 260px"><h1 aria-live="polite" style="margin: 0 0 4px; font-size: 26px; letter-spacing: -0.02em">{{{{ buildTitle }}}}</h1>
<p style="margin: 0; font-size: 15px; line-height: 1.45; {MUT}">Your project doesn't change until you choose. This can take up to 20 minutes.</p></div>
</div>
<sc-for list="{{{{ lanes }}}}" as="l" hint-placeholder-count="2">
<div style="display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; border-top: 1px solid #d3dae4; padding-top: 16px">
<span style="flex: 0 0 170px; display: flex; gap: 10px; align-items: center"><span aria-hidden="true" style="width: 14px; height: 14px; border-radius: 50%; background: {{{{ l.color }}}}"></span><span><b style="font-weight: 600">{{{{ l.name }}}}</b><br><span style="font-size: 13px; {MUT}">{{{{ l.model }}}}</span></span></span>
<span style="flex: 1 1 200px; font-size: 16px">{{{{ l.status }}}}</span>
<button type="button" onClick="{{{{ l.stop }}}}" aria-label="{{{{ l.stopLabel }}}}" style="{SEC}">Stop</button>
</div>
</sc-for>
<div>{btn('Cancel','goHome',LNK)}</div>
</div>'''
result=f'''{request}
<div style="{CARD}padding: 24px; display: flex; flex-wrap: wrap; gap: 28px">
<div style="flex: 1 1 340px">{shot(K,ALTK)}</div>
<div style="flex: 1 1 340px; display: flex; flex-direction: column; gap: 16px">
<div style="display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between">{tag("Claude's version",OR)}<span style="font-size: 13px; {MUT}">{{{{ claudeModel }}}}</span></div>
<h1 style="margin: 0; font-size: 34px; line-height: 1.1; letter-spacing: -0.025em">Best result</h1>
{reasons(["Shows each person's share and who is in each split","Shares leftover cents fairly between friends","Has broader tests for the money calculations"])}
<p style="margin: 0; font-size: 15px; line-height: 1.45; {MUT}"><b style="color: #10141c; font-weight: 600">Tests passed.</b> Watch out: trips are limited to 20 people.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: auto">{btn('Use this','useClaude',PRI)}{btn('Open it','openIt')}{btn('See code changes','codeClaude',LNK)}</div>
</div>
</div>
<div><button type="button" onClick="{{{{ toggleOther }}}}" aria-expanded="{{{{ showOther }}}}" style="{LNK}">{{{{ otherLabel }}}}</button></div>
{sif('showOther',other)}'''
def half(name,col,src,alt,why,choose,fn): return f'''<div style="{CARD}flex: 1 1 320px; padding: 20px; display: flex; flex-direction: column; gap: 14px">
{shot(src,alt)}
{tag(name,col)}
<p style="margin: 0; font-size: 16px; line-height: 1.45"><b style="font-weight: 600">{choose}</b> {why}</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: auto">{btn('Use this one',fn,PRI)}{btn('Open it','openIt')}{btn('See code changes',fn.replace('use','code'),LNK)}</div></div>'''
close=f'''{request}
<div><h1 style="margin: 0 0 6px; font-size: 34px; letter-spacing: -0.025em">Close call</h1><p style="margin: 0; font-size: 16px; line-height: 1.45; {MUT}">The judges disagree. Both pass their tests, so it comes down to what you care about.</p></div>
<div style="display: flex; flex-wrap: wrap; gap: 20px">
{half("Claude's version",OR,K,ALTK,"being able to fix mistakes and handle bigger groups.","Choose this for",'useClaude')}
{half("Codex's version",BL,T,ALTT,"a simpler app with less to learn and less code.","Choose this for",'useCodex')}
</div>'''
solo=f'''{request}
<div style="{CARD}padding: 24px; display: flex; flex-wrap: wrap; gap: 28px">
<div style="flex: 1 1 300px">{sif('claudeDone',shot(K,ALTK))}{sif('codexDone',shot(T,ALTT))}</div>
<div style="flex: 1 1 340px; display: flex; flex-direction: column; gap: 14px">
<h1 style="margin: 0; font-size: 30px; line-height: 1.1; letter-spacing: -0.025em">Only {{{{ soloName }}}} finished</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.45">{{{{ soloWhy }}}}</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Use this','useSolo',PRI)}{btn('Open it','openIt')}{btn('Try {{ rivalName }} again','retryOther')}{btn('See code changes','codeSolo',LNK)}</div>
</div></div>'''
single=f'''{request}
<div style="{CARD}padding: 24px; display: flex; flex-direction: column; gap: 14px">
<span style="display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600"><span aria-hidden="true" style="width: 14px; height: 14px; border-radius: 50%; background: {{{{ soloColor }}}}"></span>{{{{ soloName }}}} worked alone</span>
<h1 style="margin: 0; font-size: 30px; letter-spacing: -0.025em">{{{{ soloName }}}} is done</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.45">The change is ready and the tests pass. Not sure about it? Get a second version to compare.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Use this','useSolo',PRI)}{btn('Open it','openIt')}<button type="button" onClick="{{{{ secondOpinion }}}}" style="{SEC}">Have {{{{ rivalName }}}} try it too</button>{btn('See code changes','codeSolo',LNK)}</div>
</div>'''
memory=f'''<div style="{CARD}padding: 20px; display: flex; flex-direction: column; gap: 12px">
<div style="display: flex; justify-content: space-between; align-items: center; gap: 12px"><h2 style="margin: 0; font-size: 18px">What the app remembers</h2>{btn('Close','toggleMemory',LNK)}</div>
<p style="margin: 0; font-size: 14px; line-height: 1.45; {MUT}">Any agent that joins gets this list and your current project. Edit anything that's wrong.</p>
<div style="display: flex; flex-direction: column; gap: 10px">
<label style="font-size: 14px; font-weight: 600">You asked for<input value="A trip expense splitter, plain HTML, no dependencies" readonly style="font: inherit; font-weight: 400; font-size: 15px; width: 100%; box-sizing: border-box; min-height: 44px; margin-top: 4px; padding: 0 12px; border: 1px solid #b9c3d1; border-radius: 10px"></label>
<label style="font-size: 14px; font-weight: 600">Decided<input value="Use the cat theme" readonly style="font: inherit; font-weight: 400; font-size: 15px; width: 100%; box-sizing: border-box; min-height: 44px; margin-top: 4px; padding: 0 12px; border: 1px solid #b9c3d1; border-radius: 10px"></label>
<label style="font-size: 14px; font-weight: 600">Rejected<input value="The camper van design" readonly style="font: inherit; font-weight: 400; font-size: 15px; width: 100%; box-sizing: border-box; min-height: 44px; margin-top: 4px; padding: 0 12px; border: 1px solid #b9c3d1; border-radius: 10px"></label>
</div></div>'''
session=f'''{request}
<div style="{CARD}padding: 18px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between">
<div style="flex: 1 1 300px"><p aria-live="polite" style="margin: 0; font-size: 18px; font-weight: 600">{{{{ usedName }}}}'s version is in your project</p><p style="margin: 4px 0 0; font-size: 14px; {MUT}">Commit it yourself whenever you're ready.</p></div>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('See code changes','codeUsed',LNK)}{btn('What it remembers','toggleMemory',LNK)}{btn('Undo','undo')}</div>
</div>
{sif('showMemory',memory)}
{composer("What's next?",'Ask for a change','Send',2)}'''
warn=f'''{request}
<div style="{CARD}padding: 28px; display: flex; flex-direction: column; gap: 14px; max-width: 620px; box-sizing: border-box">
<h1 style="margin: 0; font-size: 28px; letter-spacing: -0.02em">You edited app.js while they were working</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.5">Using this version would replace those edits. You can keep yours and come back to this result later.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Keep my edits','keepMine',PRI)}{btn('Replace them','forceUse')}</div>
</div>'''
failed=f'''{request}
<div style="{CARD}padding: 28px; display: flex; flex-direction: column; gap: 14px; max-width: 620px; box-sizing: border-box">
<h1 style="margin: 0; font-size: 28px; letter-spacing: -0.02em">Neither agent finished</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.5">You stopped both of them. Your project hasn't changed, and your request is saved.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Try again','rebuild',PRI)}{btn('Edit the request','goHome')}</div>
</div>'''
nochange=f'''{request}
<div style="{CARD}padding: 28px; display: flex; flex-direction: column; gap: 14px; max-width: 620px; box-sizing: border-box">
<h1 style="margin: 0; font-size: 28px; letter-spacing: -0.02em">Your project already does this</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.5">Claude and Codex both checked and found nothing to change. If something still looks wrong, describe what you see.</p>
<div>{btn('Edit the request','goHome',PRI)}</div>
</div>'''
signin=f'''<div style="{CARD}padding: 28px; display: flex; flex-direction: column; gap: 14px; max-width: 620px; box-sizing: border-box">
<h1 style="margin: 0; font-size: 28px; letter-spacing: -0.02em">Sign in to Codex</h1>
<p style="margin: 0; font-size: 16px; line-height: 1.5">Claude is ready. Codex needs you to sign in with your ChatGPT account. This app never sees your password.</p>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{btn('Sign in to Codex','signIn',PRI)}{btn('Use only Claude for now','claudeOnly')}</div>
</div>'''
code=f'''<div>{btn('Back','codeBack',LNK)}</div>
<div style="display: flex; flex-wrap: wrap; gap: 14px 20px; align-items: center; justify-content: space-between">
<div style="flex: 1 1 320px"><h1 style="margin: 0 0 4px; font-size: 30px; letter-spacing: -0.025em">What {{{{ codeBy }}}} changed</h1>
<p style="margin: 0; font-size: 15px; line-height: 1.45; {MUT}">{{{{ codeSummary }}}}</p></div>
{sif('codeBoth','<div role="group" aria-label="Whose code?" style="display: inline-flex; padding: 4px; gap: 4px; background: #dfe5ee; border-radius: 12px"><sc-for list="{{ codeVersions }}" as="m" hint-placeholder-count="2"><button type="button" onClick="{{ m.pick }}" aria-pressed="{{ m.on }}" style="font: inherit; font-size: 15px; font-weight: 600; min-height: 44px; padding: 0 16px; border: 0; border-radius: 9px; cursor: pointer; color: #10141c; background: {{ m.bg }}">{{ m.label }}</button></sc-for></div>')}
</div>
<div style="{CARD}display: flex; flex-wrap: wrap; overflow: clip">
<div role="group" aria-label="Changed files" style="flex: 1 1 250px; padding: 10px; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px">
<sc-for list="{{{{ codeFiles }}}}" as="f" hint-placeholder-count="7"><button type="button" onClick="{{{{ f.pick }}}}" aria-pressed="{{{{ f.on }}}}" style="font: inherit; text-align: left; min-height: 54px; padding: 7px 12px; border: 0; border-radius: 9px; cursor: pointer; color: #10141c; background: {{{{ f.bg }}}}"><span style="display: flex; justify-content: space-between; gap: 8px; font-size: 15px; font-weight: 600"><span>{{{{ f.name }}}}</span><span style="font-size: 13px; color: #17653c">{{{{ f.count }}}}</span></span><span style="font-size: 13px; {MUT}">{{{{ f.note }}}}</span></button></sc-for>
</div>
<div style="flex: 999 1 420px; min-width: 0; border-left: 1px solid #d3dae4">
<p style="margin: 0; padding: 14px 16px; font-size: 14px; border-bottom: 1px solid #d3dae4"><b style="font-weight: 600">{{{{ codeName }}}}</b> <span style="{MUT}">{{{{ codeShown }}}}</span></p>
<div role="region" tabindex="0" aria-label="Code" style="overflow-x: auto; padding: 8px 0; {MONO}font-size: 13px; line-height: 1.65"><div style="min-width: max-content">
<sc-for list="{{{{ codeLines }}}}" as="c" hint-placeholder-count="18"><div style="display: flex; white-space: pre; padding: 0 16px 0 0; background: {{{{ c.bg }}}}"><span aria-hidden="true" style="flex: none; width: 44px; padding-right: 12px; text-align: right; color: #525c6c">{{{{ c.n }}}}</span><span style="flex: none; width: 18px">{{{{ c.sign }}}}</span><span>{{{{ c.text }}}}</span></div></sc-for>
</div></div>
</div>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{sif('codeCanUse',btn('Use this version','codeUse',PRI))}{btn('Open in VS Code','openEditor')}</div>'''
settings=f'''<div style="{CARD}padding: 20px; display: flex; flex-direction: column; gap: 12px">
<div style="display: flex; justify-content: space-between; align-items: center"><h2 style="margin: 0; font-size: 18px">Models</h2>{btn('Close','toggleSettings',LNK)}</div>
<div role="group" aria-label="Model level" style="display: flex; flex-wrap: wrap; gap: 12px">
<sc-for list="{{{{ levels }}}}" as="v" hint-placeholder-count="2"><button type="button" onClick="{{{{ v.pick }}}}" aria-pressed="{{{{ v.on }}}}" style="font: inherit; text-align: left; flex: 1 1 240px; padding: 14px 16px; border-radius: 12px; cursor: pointer; color: #10141c; background: #ffffff; border: 2px solid {{{{ v.line }}}}"><b style="font-size: 16px; font-weight: 600">{{{{ v.label }}}}</b><br><span style="font-size: 14px; {MUT}">{{{{ v.models }}}}</span><br><span style="font-size: 14px; {MUT}">{{{{ v.use }}}}</span></button></sc-for>
</div>
<p style="margin: 0; font-size: 14px; {MUT}">Both use medium thinking. Your choice stays until you change it.</p>
</div>'''
notice=f'''<div role="status" style="display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; justify-content: space-between; padding: 6px 16px; background: #10141c; color: #ffffff; border-radius: 12px; font-size: 15px"><span>{{{{ notice }}}}</span><button type="button" onClick="{{{{ closeNotice }}}}" style="font: inherit; font-weight: 600; min-height: 44px; padding: 0 6px; background: none; border: 0; color: #ffffff; text-decoration: underline; cursor: pointer">OK</button></div>'''
main=f'''<div style="min-height: 820px; box-sizing: border-box; background: #eef1f5; {FF}">
<header style="display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: center; justify-content: space-between; padding: 14px clamp(16px, 3vw, 32px); border-bottom: 1px solid #d3dae4; background: #ffffff">
<button type="button" onClick="{{{{ goHome }}}}" aria-label="Both, start a new request" style="font: inherit; font-size: 20px; font-weight: 700; letter-spacing: -0.02em; min-height: 44px; padding: 0; background: none; border: 0; color: #10141c; display: flex; align-items: center; gap: 10px; cursor: pointer"><svg aria-hidden="true" width="38" height="24" viewBox="0 0 38 24"><circle cx="12" cy="12" r="12" fill="{OR}"/><circle cx="26" cy="12" r="12" fill="{BL}"/><path d="M19 2.25a12 12 0 0 1 0 19.5a12 12 0 0 1 0-19.5Z" fill="#10141c"/></svg>Both</button>
<div style="display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center">{btn('trip-splitter','pickProject',LNK,' aria-label="Project: trip-splitter. Change project"')}<button type="button" onClick="{{{{ toggleSettings }}}}" aria-expanded="{{{{ showSettings }}}}" style="{SEC}">Models: {{{{ levelName }}}}</button></div>
</header>
<main style="max-width: 920px; margin: 0 auto; box-sizing: border-box; padding: 28px clamp(16px, 3vw, 32px) 40px; display: flex; flex-direction: column; gap: 20px">
{sif('notice',notice)}
{sif('showSettings',settings)}
'''+'\n'.join(sif('is'+n.capitalize(),b) for n,b in dict(home=home,building=building,result=result,close=close,solo=solo,single=single,session=session,warn=warn,failed=failed,nochange=nochange,signin=signin,code=code).items())+'\n</main>\n</div>'
script='const CODE = '+CODE+';\n'+'''class Component extends DCLogic {
  constructor(props) {
    super(props);
    const s = props.screen ?? 'home';
    this.state = { screen: s, mode: s === 'session' || s === 'single' ? 'Claude' : 'Both', step: s === 'building' ? 2 : 0, runs: 0, used: 'Claude', level: 'Best', back: 'result', codeFrom: 'result', codeBy: 'Claude', file: 0, stopped: [],
      text: s === 'home' ? 'A small web app that splits trip expenses between friends' : '',
      asked: s === 'single' ? 'Add a dark theme' : 'A small web app that splits trip expenses between friends', other: !!props.other, settings: !!props.settings, memory: !!props.memory };
  }
  componentWillUnmount() { clearInterval(this.timer); }
  go(screen, more) { clearInterval(this.timer); this.setState({ screen, settings: false, memory: false, other: false, notice: '', ...more }); }
  start(mode, asked, only) {
    this.go('building', { mode, asked, only: only || '', step: 0, stopped: [], text: '' });
    this.timer = setInterval(() => {
      if (this.state.step < 4) return this.setState({ step: this.state.step + 1 });
      const runs = this.state.runs + (mode === 'Both' ? 1 : 0);
      this.go(mode !== 'Both' ? 'single' : this.state.stopped.length ? 'solo' : runs % 2 ? 'result' : 'close', { runs });
    }, 1100);
  }
  stop(name) {
    const stopped = [...this.state.stopped, name];
    if (this.state.only) return this.go('solo', { stopped, only: '' });
    if (this.state.mode !== 'Both' || stopped.length === 2) return this.go('failed', { stopped });
    this.setState({ stopped });
  }
  code(name) { this.go('code', { codeFrom: this.state.screen, codeBy: name, file: 0 }); }
  use(name) { this.go('session', { used: name, mode: name, back: this.state.screen === 'warn' ? this.state.back : this.state.screen === 'code' ? this.state.codeFrom : this.state.screen }); }
  renderVals() {
    const s = this.state;
    const M = { Best: { Claude: 'Opus 5.6', Codex: 'GPT-6.3 Astra' }, Fast: { Claude: 'Sonnet 5.6', Codex: 'GPT-6.2 Sol' } };
    const color = { Claude: '#ff8a3d', Codex: '#3d6bff' };
    const steps = ['Reading your project', 'Building', 'Looking at its own screenshots', 'Running the tests', 'Finished, judges are comparing'];
    const active = s.only ? [s.only] : s.mode === 'Both' ? ['Claude', 'Codex'] : [s.mode];
    const flags = {};
    for (const n of ['home', 'building', 'result', 'close', 'solo', 'single', 'session', 'warn', 'failed', 'nochange', 'signin', 'code']) flags['is' + n[0].toUpperCase() + n.slice(1)] = s.screen === n;
    const solo = s.mode === 'Both' ? (s.stopped.includes('Claude') ? 'Codex' : 'Claude') : s.mode;
    const other = solo === 'Claude' ? 'Codex' : 'Claude';
    const say = (notice) => this.setState({ notice });
    const origin = s.codeFrom === 'session' ? s.back : s.codeFrom;
    const list = CODE[origin === 'single' ? 'edit' : s.codeBy];
    const file = list[s.file];
    const added = list.reduce((n, f) => n + f.add, 0), cut = list.reduce((n, f) => n + f.cut, 0);
    let line = 0;
    return {
      ...flags,
      codeClaude: () => this.code('Claude'), codeCodex: () => this.code('Codex'), codeSolo: () => this.code(solo), codeUsed: () => this.code(s.used),
      codeBack: () => this.go(s.codeFrom), codeUse: () => this.use(s.codeBy), codeCanUse: s.codeFrom !== 'session', codeBoth: origin === 'result' || origin === 'close', codeBy: s.codeBy,
      codeSummary: (origin === 'single' ? '1 file edited, ' + added + ' lines added, ' + cut + ' removed.' : list.length + ' new files, ' + added.toLocaleString('en-US') + ' lines.') + (s.codeFrom === 'session' ? ' This version is in your project.' : ' Nothing is in your project yet.'),
      codeVersions: ['Claude', 'Codex'].map((label) => ({ label, on: s.codeBy === label, bg: s.codeBy === label ? '#ffffff' : 'transparent', pick: () => this.setState({ codeBy: label, file: 0 }) })),
      codeFiles: list.map((f, i) => ({ name: f.name, note: f.note, count: '+' + f.add + (f.cut ? ' \u2212' + f.cut : ''), on: i === s.file, bg: i === s.file ? '#e6ebf2' : 'transparent', pick: () => this.setState({ file: i }) })),
      codeName: file.name, codeShown: file.lines.length < file.total ? 'First ' + file.lines.length + ' of ' + file.total + ' lines in this preview' : '',
      codeLines: file.lines.map(([k, text]) => ({ n: k === '-' ? '' : ++line, sign: k === '-' ? '\u2212' : k, text, bg: k === '+' ? '#e5f5eb' : k === '-' ? '#fdeaea' : 'transparent' })),
      text: s.text, asked: s.asked,
      type: (e) => this.setState({ text: e.target.value, note: '' }),
      modes: ['Both', 'Claude', 'Codex'].map((label) => ({ label, on: s.mode === label, bg: s.mode === label ? '#ffffff' : 'transparent', pick: () => this.setState({ mode: label, note: '' }) })),
      hint: s.note || (s.mode === 'Both' ? 'Both build it at the same time. You get the best result.' : s.screen === 'session' && s.mode === s.used ? s.mode + ' continues from here.' : s.screen === 'session' ? s.mode + ' takes over with your project and past decisions.' : 'Only ' + s.mode + ' builds this one.'),
      build: () => { const t = s.text.trim(); if (!t) return this.setState({ note: 'Type what you want first.' }); this.setState({ note: '' }); this.start(s.mode, t); },
      buildTitle: s.only ? s.only + ' is building its own version' : s.mode === 'Both' ? 'Claude and Codex are both building this' : s.mode + ' is building this',
      lanes: active.map((name, i) => ({ name, color: color[name], model: M[s.level][name] + ', medium', x: (i ? 106 - s.step * 14 : s.step * 5) + 'px',
        status: s.stopped.includes(name) ? 'Stopped' : s.mode !== 'Both' && s.step === 4 ? 'Finished' : steps[s.step], stop: () => this.stop(name), stopLabel: 'Stop ' + name })),
      claudeModel: M[s.level].Claude + ', medium',
      showOther: s.other, otherLabel: s.other ? 'Hide the other result' : 'See the other result', toggleOther: () => this.setState({ other: !s.other }),
      useClaude: () => this.use('Claude'), useCodex: () => this.use('Codex'), useSolo: () => this.use(solo),
      soloName: solo, soloColor: color[solo], rivalName: solo === 'Claude' ? 'Codex' : 'Claude',
      secondOpinion: () => this.start('Both', s.asked, other), retryOther: () => this.start('Both', s.asked, other), rebuild: () => this.start('Both', s.asked),
      claudeDone: solo === 'Claude', codexDone: solo === 'Codex', soloWhy: other + (s.stopped.length ? ' was stopped' : ' reached its usage limit') + ', so there was nothing to compare. ' + solo + '’s version passes its tests.',
      usedName: s.used, undo: () => this.go(s.back === 'session' ? 'result' : s.back),
      keepMine: () => this.go('result'), forceUse: () => this.use('Claude'),
      showMemory: s.memory, toggleMemory: () => this.setState({ memory: !s.memory }),
      showSettings: s.settings, toggleSettings: () => this.setState({ settings: !s.settings }), levelName: s.level,
      levels: ['Best', 'Fast'].map((label) => ({ label, on: s.level === label, line: s.level === label ? '#10141c' : '#d3dae4', models: M[label].Claude + ' and ' + M[label].Codex, use: label === 'Best' ? 'New features and big changes' : 'Small, simple changes', pick: () => this.setState({ level: label }) })),
      goHome: () => this.go('home', { mode: 'Both', text: s.asked }), openIt: () => say('In the real app, this opens the finished version in a new tab.'), openEditor: () => say('In the real app, this opens the folder in VS Code so you can read or run it there.'), pickProject: () => say('In the real app, this lets you choose another project folder.'),
      signIn: () => say('In the real app, this opens Codex’s own sign-in page. This app never sees your password.'), claudeOnly: () => this.go('home', { mode: 'Claude', text: s.asked }),
      notice: s.notice, closeNotice: () => say(''),
    };
  }
}'''
open('Main.dc.html','w').write(page('Both, clickable prototype',main,script,1200,820,{'screen':{'editor':'enum','options':['home','building','result','close','solo','single','session','warn','failed','nochange','signin','code'],'default':'home'},'other':{'editor':None},'memory':{'editor':None},'settings':{'editor':None}}))
B={};O=[]
def board(f,x,y,w,h,title,**k): B[f]=dict(x=x,y=y,w=w,h=h,title=title,**k);O.append(f)
board('Main.dc.html',0,0,1200,820,'Try it: clickable prototype',expand='fill',is_interactive=True)
def wrap(f,title,x,y,w,h,attrs):
    open(f,'w').write(page(title,f'<div style="width: {w}px; height: {h}px; overflow: hidden; background: #eef1f5"><dc-import name="Main" {attrs} hint-size="100%,820px"></dc-import></div>',EMPTY,w,h)); board(f,x,y,w,h,title)
wrap('Phone.dc.html','On a phone',1280,0,390,1060,'screen="result"')
scr=[('Building','2. Building','screen="building"',820),('Result','3. Best result, other version open','screen="result" other="{{ true }}"',960),('Code','See code changes, from any result','screen="code"',900),('Close','3b. Close call','screen="close"',900),('OnlyOne','3c. Only one finished','screen="solo"',820),
('Session','4. After Use this, memory open','screen="session" memory="{{ true }}"',960),('Single','5. One agent worked alone','screen="single"',820),('Warning','Safety: you edited the same file','screen="warn"',820),('Models','Model settings','screen="home" settings="{{ true }}"',900),('NoChange','3d. Nothing to change','screen="nochange"',820),('SignIn','First time: sign in','screen="signin"',820)]
for i,(f,t,a,h) in enumerate(scr): wrap(f+'.dc.html',t,(i%6)*1280,1740+(i//6)*1080,1200,h,a)

# ---- flow
W,H=2268,1240; E=[];A=[];L=[];n=[0]
def card(x,cy,t,sub='',w=220,h=92,fill='#ffffff',line='#b9c3d1',col='#10141c'):
    s=f'<b style="font-weight: 600">{t}</b>'+(f'<br><span style="font-size: 14px">{sub}</span>' if sub else '')
    E.append(f'<div style="position: absolute; left: {x}px; top: {cy-h//2}px; width: {w}px; height: {h}px; box-sizing: border-box; padding: 8px 12px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 16px; line-height: 1.3; background: {fill}; border: 1.5px solid {line}; border-radius: 14px; color: {col}"><span>{s}</span></div>')
def dia(x,cy,t,w=220,h=132): E.append(f'<div style="position: absolute; left: {x}px; top: {cy-h//2}px; width: {w}px; height: {h}px; box-sizing: border-box; padding: 8px 44px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 16px; font-weight: 600; line-height: 1.25; background: #d5ddea; clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%)"><span>{t}</span></div>')
def seg(x1,y1,x2,y2,name=None):
    head=name is not None; hz=y1==y2; ln=abs(x2-x1)+abs(y2-y1); h=4 if head else 0; fwd=(x2>x1) if hz else (y2>y1)
    x,y=min(x1,x2),min(y1,y2); d=''; end=''
    if head:
        n[0]+=1; end=f' marker-end="url(#dc-arrow-head-filled-{n[0]})"'
        d=f'<defs><marker id="dc-arrow-head-filled-{n[0]}" orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible"><path d="M0 0 L4 2 L0 4 Z" fill="#525c6c" stroke="none" style="stroke: none; fill: #525c6c; fill: context-stroke"/></marker></defs>'
    if hz: w_,h_,l,t=ln,8,x,y-4; p=f'M 0 4 L {ln-h} 4' if fwd else f'M {ln} 4 L {h} 4'
    else: w_,h_,l,t=8,ln,x-4,y; p=f'M 4 0 L 4 {ln-h}' if fwd else f'M 4 {ln} L 4 {h}'
    a=f'role="img" aria-label="{name}"' if head else 'aria-hidden="true"'
    A.append(f'<svg {a} width="{w_}" height="{h_}" viewBox="0 0 {w_} {h_}" preserveAspectRatio="none" style="position: absolute; left: {l}px; top: {t}px; width: {w_}px; height: {h_}px; overflow: visible; fill: none; stroke: #525c6c; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round">{d}<path d="{p}"{end}></path></svg>')
def lab(x,y,t,w): L.append(f'<div style="position: absolute; left: {x}px; top: {y}px; width: {w}px; text-align: center; font-size: 13px; line-height: 16px; font-weight: 600; color: #3b4453">{t}</div>')
r0,r1,r2,r3,r4=230,430,630,830,1030
c=[64+320*i for i in range(7)]
card(c[0],r1,'Type a request','Then click Build it'); dia(c[1],r1,'Who builds it?'); card(c[2],r1,'Both build it','Each in its own copy, then two blind judges'); dia(c[3],r1,'Do the judges agree?')
card(c[4],r1,'Best result','Three reasons, one warning',fill='#10141c',line='#10141c',col='#ffffff'); dia(c[5],r1,'Did you edit the same files?'); card(c[6],r1,'It’s in your project','Undo takes you back')
card(c[1],r2,'One agent builds it','Claude or Codex'); card(c[3],r2,'Close call','Best reason for each'); card(c[6],r2,'Ask for a change','The agent you picked continues')
card(c[2],r0,'Neither finished','Project unchanged, try again'); card(c[2],r3,'Only one finished','Try the other again'); card(c[2],r4,'One result','Have the other agent try it too'); card(c[5],r0,'Warning','Keep my edits, or replace them')
card(c[4],r0,'Code changes','Every file and line. Back returns you.')
R=lambda i:c[i]+220; X=lambda i:c[i]+110
seg(R(0),r1,c[1]-1,r1,'From Type a request to Who builds it?')
seg(R(1),r1,c[2]-1,r1,'From Who builds it? to Both build it, when Both is selected'); lab(R(1)+30,r1-28,'Both',40)
seg(X(1),r1+66,X(1),r2-47,'From Who builds it? to One agent builds it, when one is selected'); lab(X(1)+12,r1+78,'Claude or Codex',112)
seg(R(2),r1,c[3]-1,r1,'From Both build it to Do the judges agree?')
seg(R(3),r1,c[4]-1,r1,'From Do the judges agree? to Best result, if yes'); lab(R(3)+34,r1-28,'yes',32)
seg(X(3),r1+66,X(3),r2-47,'From Do the judges agree? to Close call, if no'); lab(X(3)+12,r1+78,'no',24)
seg(R(4),r1,c[5]-1,r1,'From Best result to Did you edit the same files?, on Use this'); lab(R(4)+18,r1-28,'Use this',64)
seg(R(5),r1,c[6]-1,r1,'From Did you edit the same files? to It’s in your project, if no'); lab(R(5)+38,r1-28,'no',24)
seg(X(5),r1-66,X(5),r0+47,'From Did you edit the same files? to Warning, if yes'); lab(X(5)+12,r1-98,'yes',28)
seg(R(5),r0,X(6),r0); seg(X(6),r0,X(6),r1-47,'From Warning to It’s in your project, on Replace them'); lab(R(5)+56,r0-28,'Replace them',96)
seg(X(2),r1-46,X(2),r0+47,'From Both build it to Neither finished, if both stop'); lab(X(2)+12,r1-108,'both stop',68)
seg(X(2),r1+46,X(2),r3-47,'From Both build it to Only one finished, if one stops'); lab(X(2)+12,r2-8,'one stops',68)
seg(X(1),r2+46,X(1),r4); seg(X(1),r4,c[2]-1,r4,'From One agent builds it to One result')
seg(R(3),r2,X(5),r2); seg(R(2),r3,X(5),r3); seg(R(2),r4,X(5),r4); seg(X(5),r4,X(5),r1+67,'From Close call, Only one finished and One result to Did you edit the same files?, on Use this')
lab(R(3)+40,r2-28,'Use this one',92); lab(R(2)+40,r3-28,'Use this',64); lab(R(2)+40,r4-28,'Use this',64)
seg(X(6),r1+46,X(6),r2-47,'From It’s in your project to Ask for a change')
seg(X(4),r1-46,X(4),r0+47,'From Best result to Code changes, on See code changes'); lab(X(4)+12,r1-108,'See code changes',116)
yl=1150; seg(X(6),r2+46,X(6),yl); seg(X(6),yl,X(0),yl); seg(X(0),yl,X(0),r1+47,'From Ask for a change back to Type a request, with the agent you picked already selected')
lab(1000,yl+12,'Same box, with the agent you picked already selected. Switch to Both any time.',520)
body=f'<div style="position: relative; width: {W}px; height: {H}px; background: #eef1f5; {FF}">\n'+'\n'.join(A)+f'\n<h1 style="position: absolute; left: 64px; top: 64px; margin: 0; font-size: 40px; letter-spacing: -0.025em">What happens after each click</h1>\n'+'\n'.join(E)+'\n'+'\n'.join(L)+'\n</div>'
open('Flow.dc.html','w').write(page('What happens after each click',body,EMPTY,W,H)); board('Flow.dc.html',0,4060,W,H,'Button flow')

# ---- tables
def table(cls,heads,ws,rows):
    th=''.join(f'<th scope="col" style="width: {w}%; text-align: left; padding: 12px 16px; font-size: 14px; font-weight: 600; background: #dfe5ee">{h}</th>' for h,w in zip(heads,ws))
    tr=''
    for r in rows: tr+='<tr>'+''.join((f'<th scope="row" style="text-align: left; vertical-align: top; padding: 13px 16px; font-size: 16px; font-weight: 600; border-top: 1px solid #d3dae4">{v}</th>' if i==0 else f'<td style="vertical-align: top; padding: 13px 16px; font-size: 16px; line-height: 1.4; border-top: 1px solid #d3dae4">{v}</td>') for i,v in enumerate(r))+'</tr>\n'
    return f'<table class="{cls}" style="width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; overflow: clip; background: #ffffff; border: 1px solid #d3dae4; border-radius: 14px"><thead><tr>{th}</tr></thead><tbody>\n{tr}</tbody></table>'
def doc(f,title,inner,x,y,w,h):
    open(f,'w').write(page(title,f'<div style="width: {w}px; min-height: {h}px; box-sizing: border-box; padding: 56px; background: #eef1f5; display: flex; flex-direction: column; gap: 24px; {FF}"><h1 style="margin: 0; font-size: 40px; letter-spacing: -0.025em">{title}</h1>\n{inner}</div>',EMPTY,w,h)); board(f,x,y,w,h,title)
h2=lambda t:f'<h2 style="margin: 12px 0 -8px; font-size: 22px; letter-spacing: -0.01em">{t}</h2>'
bh=['Button','What it does','What you see next'];bw=[26,42,32]
buttons=h2('Asking')+table('t',bh,bw,[
('Both / Claude / Codex','Chooses who builds this request. Your choice stays until you change it.','The line below explains the choice'),
('Build it, or Send','Copies your project as it is now and starts the agents','Building'),
('Models: Best','Switches both agents between Best and Fast, as a matched pair','A small panel on the same screen')])+h2('While they work')+table('t',bh,bw,[
('Stop','Stops one agent. The other carries on.','Only one finished'),
('Cancel','Stops everything and keeps your request','The request box')])+h2('Choosing')+table('t',bh,bw,[
('Use this','Saves a restore point, then puts that version in your project','It’s in your project'),
('Open it','Opens the finished app or page in a new tab','Same screen'),
('See the other result','Shows the other version, with one line on how it differs','Opens below the best result'),
('See code changes','Shows every file that version added or edited, with the changed lines. It’s on every result, and after Use this.','Code changes'),
('Open in VS Code','Opens that version’s folder in your editor, to read or run it yourself','VS Code'),
('Have Codex try it too','Codex builds the same request from the same starting point, then the judges compare','Best result or Close call'),
('Try Codex again','Runs only the agent that didn’t finish','Best result or Close call')])+h2('Afterwards')+table('t',bh,bw,[
('Sign in to Codex','Opens Codex’s own sign-in. Only shown when you’re signed out.','The request box, once you’re signed in'),
('Undo','Restores your project to how it was before Use this','The result you chose from'),
('What it remembers','Shows your requests, decisions and rejected ideas. You can correct them.','Opens on the same screen'),
('Keep my edits','Leaves your project alone and saves the result for later','The result again'),
('Replace them','Uses the new version over your edits, with a restore point first','It’s in your project')])
doc('Buttons.dc.html','What every button does',buttons,0,5480,1200,1740)
sw=lambda c,n,u:f'<div style="flex: 1 1 150px"><div style="height: 72px; border-radius: 12px; background: {c}; border: 1px solid #b9c3d1"></div><p style="margin: 8px 0 0; font-size: 15px; line-height: 1.35"><b style="font-weight: 600">{n}</b><br>{u}</p></div>'
choices='<div style="display: flex; gap: 16px">'+sw('#eef1f5','Mist','Page')+sw('#ffffff','White','Cards')+sw('#10141c','Ink','Text and main button')+sw(OR,'Orange','Always Claude')+sw(BL,'Blue','Always Codex')+'</div>'+h2('What you decided')+table('t',['Choice','How it shows up'],[34,66],[
('One clear answer first','The best result gets the whole screen. The other version stays closed until you ask for it.'),
('You always decide','Nothing enters your project until you click Use this.'),
('Honest wording','“Best result” only appears when both judges agree. Otherwise it says “Close call”.'),
('No questions during a task','Models are set once and shown quietly on every result.'),
('The app remembers','Any agent can join later without you repeating yourself.')])+h2('What I’m suggesting')+table('t',['Choice','Why'],[34,66],[
('Two circles that overlap','Two agents, one result. They move together as the work progresses.'),
('One colour per agent','You can always tell whose work you’re looking at. Names are always shown too.'),
('One dark button per choice','The next step is obvious. A close call gets two equal ones, because neither wins.'),
('Screenshots first, code one click away','You see what you’ll get. The code is there whenever you want to check it.'),
('One typeface, Schibsted Grotesk','Plain and easy to read, so the results stand out.'),
('“Both” as a working name','It matches the main button. Easy to change.')])
doc('Choices.dc.html','Design choices',choices,1280,5480,1200,1330)
notes={'t1':dict(x=0,y=1420,text='Every screen',kind='title1',maxW=2400)}
json.dump(dict(v=3,createdOnFiles=dict(v=1,at=datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ')),title='Both app: screens and button flow',launch=dict(view='canvas'),pages=[],boards=B,order=O,notes=notes,designSystems=[]),open('canvas.json','w'),indent=1)
