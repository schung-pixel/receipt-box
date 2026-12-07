"""cap add android 직후 실행: 서명, 권한, 아이콘, 버전을 맞춘다.
서명 키와 비밀번호는 저장소에 두지 않고 환경 변수(KEYSTORE_PATH, KEYSTORE_PASSWORD)로만 받는다."""
import os, re, sys, glob
from PIL import Image

root = os.path.dirname(os.path.abspath(__file__))
app = os.path.join(root, 'android', 'app')
run = os.environ.get('RUN_NUMBER', '1')

# 1) 서명 설정과 버전
gp = os.path.join(app, 'build.gradle')
g = open(gp, encoding='utf-8').read()
sign = """    signingConfigs {
        release {
            storeFile file(System.getenv('KEYSTORE_PATH'))
            storePassword System.getenv('KEYSTORE_PASSWORD')
            keyAlias 'receipt'
            keyPassword System.getenv('KEYSTORE_PASSWORD')
            storeType 'pkcs12'
        }
    }
"""
assert 'buildTypes {' in g, 'buildTypes 블록을 찾지 못했습니다'
g = g.replace('    buildTypes {', sign + '    buildTypes {', 1)
g = re.sub(r'(buildTypes\s*\{\s*release\s*\{)', r'\1\n            signingConfig signingConfigs.release', g, count=1)
g = re.sub(r'versionCode\s+\d+', 'versionCode ' + run, g, count=1)
g = re.sub(r'versionName\s+"[^"]*"', 'versionName "1.0.' + run + '"', g, count=1)
open(gp, 'w', encoding='utf-8').write(g)

# 2) 카메라 권한
mp = os.path.join(app, 'src', 'main', 'AndroidManifest.xml')
m = open(mp, encoding='utf-8').read()
add = '    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n'
if 'permission.CAMERA' not in m:
    m = m.replace('</manifest>', add + '</manifest>')
open(mp, 'w', encoding='utf-8').write(m)

# 3) 아이콘: 적응형 아이콘 정의를 지우고 PNG 하나로 통일
src = Image.open(os.path.join(root, '..', 'icon-512.png')).convert('RGBA')
res = os.path.join(app, 'src', 'main', 'res')
for x in glob.glob(os.path.join(res, 'mipmap-anydpi-v26', 'ic_launcher*.xml')):
    os.remove(x)
for d, sz in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    for n in ('ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png'):
        p = os.path.join(res, 'mipmap-' + d, n)
        if os.path.exists(p):
            src.resize((sz, sz), Image.LANCZOS).save(p)
print('patched', run)
