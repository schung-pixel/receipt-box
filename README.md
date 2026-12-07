# 영수증 보관함 배포 안내

## 1. GitHub Pages 배포
1. GitHub에서 새 저장소를 만듭니다(예: receipt-box). 공개 저장소여야 무료 Pages를 쓸 수 있으며, API 키와 영수증 데이터는 코드에 들어 있지 않고 폰 안에만 저장됩니다.
2. 이 폴더의 파일 5개(index.html, manifest.json, sw.js, icon-192.png, icon-512.png)를 저장소 최상위에 올립니다.
3. 저장소 Settings, Pages에서 Branch를 main, 폴더를 root로 지정하고 저장합니다.
4. 1~2분 뒤 https://계정명.github.io/receipt-box/ 주소가 생깁니다.
5. 폰 Chrome에서 이 주소를 열고 메뉴의 "앱 설치" 또는 "홈 화면에 추가"를 누릅니다.

## 2. API 키 발급(영수증 인식)
1. Anthropic Console(console.anthropic.com)에서 API 키를 만듭니다.
2. 앱의 설정 탭에 키를 붙여 넣고 저장합니다. 모델 칸은 기본값(claude-haiku-5-5)을 유지하면 됩니다.

## 3. 구글 캘린더 연동(동석자 자동 채움)
1. Google Cloud Console(console.cloud.google.com)에서 프로젝트를 만듭니다.
2. API 및 서비스, 라이브러리에서 Google Calendar API를 사용 설정합니다.
3. OAuth 동의 화면을 외부로 만들고, 테스트 사용자에 본인 구글 계정을 추가합니다. 범위에 calendar.readonly를 추가합니다.
4. 사용자 인증 정보에서 OAuth 클라이언트 ID(웹 애플리케이션)를 만들고, 승인된 JavaScript 원본에 https://계정명.github.io 를 넣습니다(경로 없이 도메인까지만).
5. 발급된 클라이언트 ID를 앱 설정 탭에 붙여 넣고 저장합니다.
6. 입력 화면에서 "캘린더에서 동석자 채우기"를 누르면 구글 로그인 창이 뜹니다. 테스트 모드에서는 "확인되지 않은 앱" 경고가 나오며, 고급, 계속을 눌러 진행합니다.

## 4. 사용 방법
- 촬영 버튼을 누르면 카메라가 열리고, 촬영 직후 자동으로 인식합니다.
- 확인 화면에서 값을 고치고 저장합니다. 사진은 내역과 별도로 보관됩니다.
- 내려받기 탭에서 기간을 고르면 사진 폴더와 내역.xlsx를 담은 ZIP을 받을 수 있습니다.
- 데이터는 폰 안에만 있으므로 월 1회 정도 백업을 권장합니다.

## 안드로이드 앱(APK)

`capacitor` 폴더는 이 웹앱 주소(GitHub Pages)를 불러오는 안드로이드 앱 셸입니다. 웹 화면을 고쳐 push하면 앱에도 그대로 반영되므로 APK를 다시 설치할 필요가 없습니다.

- 서명 키 등록(최초 1회): 저장소 Settings > Secrets and variables > Actions에 `KEYSTORE_B64`(키 파일을 base64로 바꾼 값)와 `KEYSTORE_PASSWORD`를 등록합니다. 키는 저장소에 올리지 않습니다.
- 빌드: Actions 탭의 "APK 빌드"에서 Run workflow를 누르면 APK를 만들어 Releases의 `apk-latest`에 올립니다.
- 설치: 휴대전화에서 Releases의 `receipt-box.apk`를 내려받아 설치합니다(출처를 알 수 없는 앱 설치 허용 필요).
- 같은 키로 서명해야 새 APK를 기존 앱 위에 덮어 설치할 수 있으므로 키를 잃어버리지 않게 따로 보관합니다.
- 데이터: 웹앱(Chrome)과 설치한 앱은 저장 공간이 서로 달라, 설정 탭의 백업 만들기와 가져오기로 옮깁니다.
- 제한: 설치한 앱에서는 구글 캘린더 로그인이 아직 지원되지 않습니다.
