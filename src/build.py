# Builds ../index.html from the source files. Run: python3 src/build.py (from the repo root)
import os
here = os.path.dirname(os.path.abspath(__file__)); r = lambda f: open(os.path.join(here, f)).read()
s, u = r('head.html'), r('ui.js')
out = s + '<script type="text/plain" id="workerSrc">\n' + r('gnubg.js') + '\n' + r('analysis.js') + '\n' + r('worker_glue.js') + '\n</script>\n'
u = u.replace("// ---------- boot ----------", r('online.js') + '\n' + r('community.js') + '\n' + r('admin.js') + '\n' + r('pushx.js') + '\n' + r('inbox.js') + "\n" + r('don.js') + "\n" + r('logs.js') + "\n" + r('replay.js') + "\n// ---------- boot ----------", 1)
out += '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js"></script>\n'
out += "<script>\n{\n" + r('engine.js') + "\n" + r('bearoff.js') + "\n" + u + "\n}\n</script>\n</body>\n</html>\n"
import hashlib, json
bid = hashlib.sha256(out.encode()).hexdigest()[:12]
out = out.replace('__APP_BUILD__', bid)
open(os.path.join(here, '..', 'index.html'), 'w').write(out)
open(os.path.join(here, '..', 'version.json'), 'w').write(json.dumps({'build': bid}))
print('built index.html', len(out))
