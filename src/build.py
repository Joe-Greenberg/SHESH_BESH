# Builds ../index.html from the source files. Run: python3 src/build.py (from the repo root)
import os
here = os.path.dirname(os.path.abspath(__file__)); r = lambda f: open(os.path.join(here, f)).read()
s, u = r('head.html'), r('ui.js')
out = s + '<script type="text/plain" id="workerSrc">\n' + r('gnubg.js') + '\n' + r('analysis.js') + '\n' + r('worker_glue.js') + '\n</script>\n'
u = u.replace("// ---------- boot ----------", r('online.js') + '\n' + r('community.js') + '\n' + r('admin.js') + '\n' + r('pushx.js') + '\n' + r('inbox.js') + "\n// ---------- boot ----------", 1)
out += '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js"></script>\n'
out += "<script>\n{\n" + r('engine.js') + "\n" + r('bearoff.js') + "\n" + u + "\n}\n</script>\n</body>\n</html>\n"
open(os.path.join(here, '..', 'index.html'), 'w').write(out)
print('built index.html', len(out))
