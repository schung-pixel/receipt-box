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

# 3) 아이콘: 적응형 아이콘(배경 + 전경)과 구형 런처용 PNG를 함께 넣는다
res = os.path.join(app, 'src', 'main', 'res')
full = Image.open(os.path.join(root, '..', 'icon-512.png')).convert('RGBA')
fg = Image.open(os.path.join(root, 'res', 'ic_launcher_foreground.png')).convert('RGBA')
bg = Image.open(os.path.join(root, 'res', 'ic_launcher_background.png')).convert('RGBA')
for d, k in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    od = os.path.join(res, 'mipmap-' + d); os.makedirs(od, exist_ok=True)
    full.resize((int(48 * k), int(48 * k)), Image.LANCZOS).save(os.path.join(od, 'ic_launcher.png'))
    full.resize((int(48 * k), int(48 * k)), Image.LANCZOS).save(os.path.join(od, 'ic_launcher_round.png'))
    fg.resize((int(108 * k), int(108 * k)), Image.LANCZOS).save(os.path.join(od, 'ic_launcher_foreground.png'))
    bg.resize((int(108 * k), int(108 * k)), Image.LANCZOS).save(os.path.join(od, 'ic_launcher_background.png'))
ad = os.path.join(res, 'mipmap-anydpi-v26'); os.makedirs(ad, exist_ok=True)
xml = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@mipmap/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n'
for n in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    open(os.path.join(ad, n), 'w', encoding='utf-8').write(xml)
# 4) 구글 로그인에서 캘린더 권한을 받으려면 MainActivity가 권한 결과를 플러그인에 넘겨야 함
ma = os.path.join(app, 'src', 'main', 'java', 'kr', 'schung', 'receiptbox', 'MainActivity.java')
open(ma, 'w', encoding='utf-8').write('''package kr.schung.receiptbox;

import android.content.Intent;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {
    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN && requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX) {
            PluginHandle handle = getBridge().getPlugin("SocialLogin");
            if (handle == null) return;
            Plugin plugin = handle.getInstance();
            if (plugin instanceof SocialLoginPlugin) ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
        }
    }

    @Override
    public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() {}
}
''')
# 5) 로그인 플러그인이 요구하는 androidx.browser 1.9.0은 compileSdk 36과 최신 빌드 도구가 필요하므로 1.8.0으로 고정
rb = os.path.join(root, 'android', 'build.gradle')
r = open(rb, encoding='utf-8').read()
if "force 'androidx.browser:browser:1.8.0'" not in r:
    r += "\nsubprojects {\n    configurations.all {\n        resolutionStrategy { force 'androidx.browser:browser:1.8.0' }\n    }\n}\n"
    open(rb, 'w', encoding='utf-8').write(r)
print('patched', run)
