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
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReceiptOcrPlugin.class);
        super.onCreate(savedInstanceState);
    }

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
# 6) 폰 안 문자 인식(ML Kit 한국어) 플러그인과 의존성
plug = os.path.join(app, 'src', 'main', 'java', 'kr', 'schung', 'receiptbox', 'ReceiptOcrPlugin.java')
open(plug, 'w', encoding='utf-8').write('''package kr.schung.receiptbox;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions;

@CapacitorPlugin(name = "ReceiptOcr")
public class ReceiptOcrPlugin extends Plugin {
    private TextRecognizer recognizer;

    @PluginMethod
    public void recognize(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) { call.reject("이미지 없음"); return; }
        final Bitmap bmp;
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (Exception e) { call.reject("이미지 해석 실패"); return; }
        if (bmp == null) { call.reject("이미지 해석 실패"); return; }
        if (recognizer == null) recognizer = TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());
        recognizer.process(InputImage.fromBitmap(bmp, 0))
            .addOnSuccessListener(text -> {
                JSArray lines = new JSArray();
                for (Text.TextBlock b : text.getTextBlocks()) {
                    for (Text.Line l : b.getLines()) {
                        JSObject o = new JSObject();
                        o.put("text", l.getText());
                        Rect r = l.getBoundingBox();
                        if (r != null) { o.put("x", r.left); o.put("y", r.top); o.put("w", r.width()); o.put("h", r.height()); }
                        lines.put(o);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("text", text.getText());
                ret.put("lines", lines);
                ret.put("width", bmp.getWidth());
                ret.put("height", bmp.getHeight());
                call.resolve(ret);
            })
            .addOnFailureListener(e -> call.reject(e.getMessage() == null ? "문자 인식 실패" : e.getMessage()));
    }
}
''')
gp2 = os.path.join(app, 'build.gradle')
g2 = open(gp2, encoding='utf-8').read()
# 모델은 APK에 넣지 않고 구글 Play 서비스가 내려받는 방식(APK 크기 유지). 설치 직후 모델을 받도록 매니페스트에 표시
if 'text-recognition-korean' not in g2:
    g2 = re.sub(r'\ndependencies\s*\{', "\ndependencies {\n    implementation 'com.google.android.gms:play-services-mlkit-text-recognition-korean:16.0.2'", g2, count=1)
    open(gp2, 'w', encoding='utf-8').write(g2)
m2 = open(mp, encoding='utf-8').read()
if 'com.google.mlkit.vision.DEPENDENCIES' not in m2:
    m2 = m2.replace('</application>', '    <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="ocr_korean" />\n    </application>', 1)
    open(mp, 'w', encoding='utf-8').write(m2)
# 7) Play 서비스 한국어 인식 라이브러리가 안드로이드 7.0(API 24) 이상을 요구
vp = os.path.join(root, 'android', 'variables.gradle')
v = open(vp, encoding='utf-8').read()
v = re.sub(r'minSdkVersion\s*=\s*\d+', 'minSdkVersion = 24', v, count=1)
open(vp, 'w', encoding='utf-8').write(v)
print('patched', run)
