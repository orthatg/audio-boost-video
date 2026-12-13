# Two-browser speaker delay: recorder clicks target whole seconds, the other browser half seconds.
# delta = (other onset - recorder onset) - 500 ms = other's hidden speaker delay - recorder's.
import json, sys, statistics as st
j = json.load(open(sys.argv[1])); w = sorted(o['wall'] for o in j['onsets'])
own = {round(s['W']) for s in j['sched']}
A = [x for x in w if (x % 1000) < 250 or (x % 1000) > 750]   # near whole seconds -> recorder's own clicks (shifted by common delay)
c0 = st.median([((x + 500) % 1000) - 500 for x in A]) if A else None
print('recorder', j['ua'][:60], 'reported out', round(j['baseLatencyMs'] + j['outputLatencyMs'], 1), 'assumed', round(st.median(s['assumedMs'] for s in j['sched']), 1))
print('onsets', len(w), 'own-click offset from whole second (common delay) ms: %.1f' % c0)
B = [((x - c0) % 1000) - 500 for x in w if 250 < ((x - c0) % 1000) < 750]
if B: print('other-browser clicks', len(B), 'delta ms (other hidden delay - recorder hidden delay): median %.1f min %.1f max %.1f' % (st.median(B), min(B), max(B)))
