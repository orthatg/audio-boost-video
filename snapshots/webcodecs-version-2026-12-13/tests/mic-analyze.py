# Mic check analysis: round trip per click = mic onset (render time) - tap time (render time).
# true output latency = round trip - input latency; hidden = true output - what the browser assumed.
# Acoustic picture-minus-sound = timestamp-based offset - hidden.
import json, sys, statistics as st
j = json.load(open(sys.argv[1])); IN_MS = float(sys.argv[2])  # input latency from macOS HAL (ms)
mic = sorted(m['r'] for m in j['mic'])
rt = []
for t in j['taps']:
    c = [r for r in mic if 0 < r - t['t'] < 0.4]
    if c and t['assumedOutSec'] is not None: rt.append({**t, 'rtt': (c[0] - t['t']) * 1000, 'assumed': t['assumedOutSec'] * 1000})
print('browser reported base+output ms', round(j['baseLatencyMs'] + j['outputLatencyMs'], 1), 'timestamp-uncompensated', j.get('tsUncompensated'), 'track stats', j.get('trackStats'))
print('taps', len(j['taps']), 'mic onsets', len(mic), 'matched', len(rt))
R = [x['rtt'] for x in rt]; A = [x['assumed'] for x in rt]
print('round trip ms: median %.1f min %.1f max %.1f' % (st.median(R), min(R), max(R)))
print('assumed output ms: median %.1f' % st.median(A))
hid = [x['rtt'] - IN_MS - x['assumed'] for x in rt]
print('hidden output latency (rtt - HAL input %.1f - assumed): median %.1f min %.1f max %.1f ms' % (IN_MS, st.median(hid), min(hid), max(hid)))
print('upper bound if input latency were 0: %.1f ms' % (st.median(R) - st.median(A)))
HS = [x for x in rt if x['H'] is not None]
rows = {}
for r in j['rows']:
    x = min(HS, key=lambda y: abs(y['H'] - r['H'])) if HS else None
    if x and abs(x['H'] - r['H']) > 3: x = None
    if x and r['off'] is not None: rows.setdefault(r['tag'], []).append((r['off'], r['off'] - (x['rtt'] - IN_MS - x['assumed'])))
print('| Case | Clicks | Timestamp-based ms | Acoustic ms |\n|---|---|---|---|')
for k, v in rows.items():
    a = [y for _, y in v]; b = [x for x, _ in v]
    print('| %s | %d | %+.1f (%+.1f..%+.1f) | %+.1f (%+.1f..%+.1f) |' % (k, len(v), st.mean(b), min(b), max(b), st.mean(a), min(a), max(a)))
