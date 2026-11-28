"""Doc tables for docs/PERFORMANCE_BASELINE.md from pass 1 (baseline.json) and pass 2 (supp.json)."""
import json

D = "/tmp/claude-0/-home-user-projet1/2e9ce526-0714-543e-ae39-45e59057a676/scratchpad/m04/"
a = json.load(open(D + "baseline.json"))
b = json.load(open(D + "supp.json"))


def f(x, nd=0):
    if x is None or (isinstance(x, float) and x != x):
        return "—"
    return f"{x:,.{nd}f}".replace(",", " ")


def mp(s, k, nd=0):
    return f"{f(s[k]['median'], nd)} / {f(s[k]['p90'], nd)}" if k in s else "—"


def med(s, k, nd=0):
    return f(s[k]["median"], nd) if k in s else "—"


out = []
P = lambda *x: out.append(" ".join(str(y) for y in x))

# Cold loads: pass 1, the conversation of 30 on the slow profile from pass 2.
cold = {"desktop": dict(a["cold:desktop"]), "lowend": dict(a["cold:lowend"])}
cold["lowend"]["Conversation (30 messages)"] = b["cold:lowend"]["Conversation (30 messages)"]
names = [k for k, v in cold["desktop"].items() if isinstance(v, dict)]
P("\n<!-- cold timing -->")
P("| Page | Usable | TTFB | FCP | LCP | TBT | Longest task | Usable | TTFB | FCP | LCP | TBT | Longest task |")
P("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
for n in names:
    cells = []
    for p in ["desktop", "lowend"]:
        s = cold[p][n]["summary"]
        cells += [mp(s, "readyMs"), mp(s, "ttfbMs"), mp(s, "fcpMs"), mp(s, "lcpMs"), mp(s, "tbtMs"), mp(s, "longestTaskMs")]
    P(f"| {n} | " + " | ".join(cells) + " |")
P("\n<!-- cold weight -->")
P("| Page | JS transferred (KB) | JS decoded (KB) | JS files | HTML transferred / decoded (KB) | Requests | DOM nodes | Long frames ≥ 50 ms: desktop / low-end (blocking ms) |")
P("|---|---:|---:|---:|---:|---:|---:|---:|")
for n in names:
    s = cold["desktop"][n]["summary"]
    l = cold["lowend"][n]["summary"]
    P(
        f"| {n} | {med(s,'jsTransferKb')} | {med(s,'jsDecodedKb')} | {med(s,'jsFiles')} | {med(s,'htmlKb')} / {med(s,'htmlDecodedKb')} | {med(s,'requests')} | {med(s,'domNodes')} | {med(s,'longFrames')} ({med(s,'longFramesBlockingMs')}) / {med(l,'longFrames')} ({med(l,'longFramesBlockingMs')}) |"
    )
cls = max(cold[p][n]["summary"]["cls"]["max"] for p in cold for n in names)
P(f"\nmax CLS over all loads: {cls}")

# LCP vs reduced motion
lm = b["lcp-motion:desktop"]
P("\n<!-- lcp motion -->")
P("| Page | FCP | LCP | LCP with reduced motion | LCP element |")
P("|---|---:|---:|---:|---|")
for pg in ["Member home", "Conscience", "Applis", "Clients", "Admin overview"]:
    x = lm[f"{pg} — no-preference"]
    y = lm[f"{pg} — reduce"]
    P(f"| {pg} | {mp(x['summary'],'fcpMs')} | {mp(x['summary'],'lcpMs')} | {mp(y['summary'],'lcpMs')} | {x['lcpElement'][0][:45]} |")

# Navigation (pass 2)
for p in ["desktop", "lowend"]:
    n = b[f"nav:{p}"]
    P(f"\n<!-- nav {p} -->")
    P("| Step | Content visible, 1st visit | Server payload complete | Network quiet | Skeleton shown | Revisit < 30 s: content visible |")
    P("|---|---:|---:|---:|---:|---:|")
    for name, v in n["first"].items():
        s = v["summary"]
        r = n["revisit"].get(name, {}).get("summary")
        skel = f"{sum(x['skeletonShown'] for x in v['samples'])}/5"
        P(f"| {name} | {mp(s,'visibleMs')} | {med(s,'rscEndMs')} | {mp(s,'networkQuietMs')} | {skel} | {mp(r,'visibleMs') if r else '—'} |")
    reloads = sum(x["fullReload"] for v in list(n["first"].values()) + list(n["revisit"].values()) for x in v["samples"])
    P(f"full reloads: {reloads}")

# Interactions (pass 2)
P("\n<!-- interactions -->")
P("| Interaction | Desktop: Event Timing max | Desktop: input → next frame | Low-end: Event Timing max | Low-end: input → next frame | Low-end: what the long frame did (first run) |")
P("|---|---:|---:|---:|---:|---|")
for name in b["ix:desktop"]:
    d = b["ix:desktop"][name]["summary"]
    l = b["ix:lowend"][name]["summary"]
    if "keyNextFrameMedianMs" in d:
        P(
            f"| {name} | {mp(d,'inpProxyMs')} | per key {med(d,'keyNextFrameMedianMs',1)} (p90 {med(d,'keyNextFrameP90Ms',1)}) | {mp(l,'inpProxyMs')} | per key {med(l,'keyNextFrameMedianMs',1)} (p90 {med(l,'keyNextFrameP90Ms',1)}, max {med(l,'keyNextFrameMaxMs',1)}) | {med(l,'domMutations')} DOM mutations (desktop {med(d,'domMutations')}); frames busy > 8.33 ms: {med(l,'framesWorkOver8Pct',1)} % (desktop {med(d,'framesWorkOver8Pct',1)} %) |"
        )
    else:
        scripts = next((x.get("longFrameScripts") for x in b["ix:lowend"][name]["samples"] if x.get("longFrameScripts")), "")
        scripts = scripts.split(" | ")[0].replace("@2yrg0-afy0ki8.js", "(react-dom)").replace("@21_rfxwbxqm5k.js", "(glisse)").replace("@1dl3r_r-vv-06.js", "(member shell)")
        extra = ""
        if "serverSavedMs" in b["ix:desktop"][name]:
            extra = f" — server saved after {b['ix:desktop'][name]['serverSavedMs']['median']:.0f} / {b['ix:lowend'][name]['serverSavedMs']['median']:.0f} ms"
        P(f"| {name}{extra} | {mp(d,'inpProxyMs')} | {mp(d,'nextFrameMs')} | {mp(l,'inpProxyMs')} | {mp(l,'nextFrameMs')} | {scripts[:150]} |")

# Streaming
rows = [("Desktop, 30 messages", b["stream:desktop"]), ("Low-end, 30 messages", b["stream:lowend"]), ("Desktop, 600 messages (40 shown)", b["stream-scaling:desktop"]["Conversation of 600 messages (40 shown)"]), ("Desktop, new chat", b["stream-scaling:desktop"]["New chat (no history)"])]
keys = [
    ("firstTokenMs", "Time to first token (ms)", 0),
    ("streamMs", "First → last character on screen (ms)", 0),
    ("charsPerSecond", "Characters per second on screen", 0),
    ("updatesPerSecond", "Visible text updates per second", 1),
    ("mainThreadBusyPct", "Main thread busy, click → end (%)", 1),
    ("scriptMs", "… script (ms)", 0),
    ("styleMs", "… style (ms)", 0),
    ("layoutMs", "… layout (ms)", 0),
    ("missedVsyncPct", "Frames that missed a 60 Hz vsync (%)", 1),
    ("workOver8Pct", "Frames busy > 8.33 ms (%)", 1),
    ("workOver16Pct", "Frames busy > 16.7 ms (%)", 1),
    ("startLateOver8Pct", "Frames whose rAF ran > 8.33 ms late (%)", 1),
    ("workMaxMs", "Worst frame (ms)", 0),
    ("longTasksMs", "Long tasks during the answer (ms)", 0),
    ("longestTaskMs", "Longest task (ms)", 0),
    ("domMutations", "DOM mutations", 0),
]
P("\n<!-- streaming -->")
P("| Metric | " + " | ".join(r[0] for r in rows) + " |")
P("|---|" + "---:|" * len(rows))
for k, label, nd in keys:
    P(f"| {label} | " + " | ".join(mp(r[1]["summary"], k, nd) for r in rows) + " |")
P("| Heap after GC, before → after the 5 answers (MB) | " + " | ".join(f"{r[1]['heapBefore']['usedMb']} → {r[1]['heapAfter']['usedMb']}" for r in rows) + " |")
P("| DOM nodes, before → after | " + " | ".join(f"{r[1]['heapBefore']['nodes']} → {r[1]['heapAfter']['nodes']}" for r in rows) + " |")

# Frames
P("\n<!-- frames -->")
P("| Scenario | Profile | Missed 60 Hz vsync | Frames busy > 8.33 ms | Frames busy > 16.7 ms | Busy p90 / worst (ms) | rAF late > 8.33 ms | Main thread busy % (script / style / layout ms) |")
P("|---|---|---:|---:|---:|---:|---:|---:|")
for name in b["frames:desktop"]:
    for p in ["desktop", "lowend"]:
        s = b[f"frames:{p}"][name]["summary"]
        busy = f"{med(s,'mainThreadBusyPct',1)} ({med(s,'scriptMs')} / {med(s,'styleMs')} / {med(s,'layoutMs')})"
        P(f"| {name} | {p} | {mp(s,'missedVsyncPct',1)} | {mp(s,'workOver8Pct',1)} | {mp(s,'workOver16Pct',1)} | {med(s,'workP90',1)} / {med(s,'workMax',1)} | {mp(s,'startLateOver8Pct',1)} | {busy} |")

# Memory
P("\n<!-- memory -->")
P("| After | JS heap used (MB) | DOM nodes | JS event listeners | Documents |")
P("|---|---:|---:|---:|---:|")
for m in b["memory"]:
    P(f"| {m['after']} | {m['usedMb']} | {m['nodes']} | {m['jsEventListeners']} | {m['documents']} |")

# Load
P("\n<!-- load -->")
for src, d in [("pass 1", a), ("pass 2", b)]:
    ls = [x["l1"] for x in d["loadavg"]]
    P(src, "1-min load average min/max:", min(ls), max(ls), d["loadavg"][0]["at"], d["loadavg"][-1]["at"])
print("\n".join(out))
