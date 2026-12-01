# BaroNote (바로노트)

통화와 회의를 실시간으로 녹취하고, 화자를 구분하고, 요약과 일정, 할 일을 추출하는 개인 & 업무 인텔리전스 앱입니다.

## 구조

```
backend/   FastAPI · Pydantic v2 · SQLAlchemy (async) · WebSocket 프록시
frontend/  Next.js 15 (App Router) · TypeScript · Tailwind · framer-motion
```

외부 서비스는 두 가지만 사용합니다.

| 역할 | 제공자 | 환경 변수 | 용도 |
|---|---|---|---|
| 음성 인식 · 화자 분리 | Deepgram (Nova-3) | `DEEPGRAM_API_KEY` | 실시간 스트리밍 녹취, 파일 녹취 |
| 요약 · 액션 · 일정 추출 | OpenAI (Structured Outputs) | `OPENAI_API_KEY` | 세션 분석 |

## 시작하기

### 1. API 키 준비

```bash
cd backend
copy .env.example .env        # macOS/Linux: cp .env.example .env
```

`backend/.env`에 두 키를 입력합니다.

- `DEEPGRAM_API_KEY`: https://console.deepgram.com
- `OPENAI_API_KEY`: https://platform.openai.com

키가 없으면 앱은 실행되지만, 녹음 시작과 분석은 키가 설정될 때까지 비활성화되고 화면에 이유가 표시됩니다.

### 2. 실행

Windows에서는 **`BaroNote.vbs`**를 더블클릭하면 됩니다. 검은 명령 창 없이 백그라운드에서 API(8000)와 웹(3000)을 실행하고, 준비되면 브라우저에서 앱을 엽니다. 처음 실행 때는 가상환경, 패키지 설치, 웹 빌드를 자동으로 합니다. 종료는 **`BaroNote-Stop.vbs`**입니다. 바탕화면 바로가기는 `powershell -File baronote.ps1 -Install`로 만들 수 있습니다. 로그는 `logs\` 폴더에 있습니다.

직접 실행하려면:

```bash
# 백엔드
cd backend
python -m venv .venv && .venv\Scripts\activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --port 8000

# 프론트엔드 (새 터미널)
cd frontend
npm install
npm run dev                                            # http://localhost:3000
```

코드를 바꾼 뒤에는 API 서버를 다시 시작해야 합니다. `uvicorn`은 파일 변경을 자동 반영하지 않습니다.

## 휴대폰으로 녹음하고 자동으로 올리기

휴대폰을 녹음기처럼 쓰면, 녹음이 끝나는 대로 데스크톱 받은 녹음에 자동으로 나타나고 녹취·분석까지 진행됩니다.

1. 컴퓨터에서 **`BaroNote-Mobile.vbs`**를 실행합니다. API는 같은 Wi-Fi의 모든 기기에 열리고, 웹은 HTTPS(3443 포트)로 열립니다.
2. 받은 녹음 화면의 **휴대폰 연결**을 누르면 QR 코드와 6자리 코드가 나옵니다 (10분 동안 유효, 한 번만 사용).
3. 휴대폰 카메라로 QR을 스캔하고 **연결하기**를 누릅니다. 한 번 연결하면 계속 유지됩니다.
4. 휴대폰에서 녹음합니다. 종료하면 기기에 먼저 저장되고, 온라인일 때 자동으로 업로드됩니다. 연결이 끊기면 다시 연결될 때까지 기다렸다가 올립니다.

- **처리**: 키가 있으면 Deepgram으로 화자 분리 녹취 후 분석합니다. 키가 없으면 휴대폰이 받아 적은 문장을 그대로 쓰고 로컬 규칙 엔진으로 분석합니다. 음성만 올라온 경우는 "녹취 대기"로 저장되며, 키를 추가한 뒤 세션에서 **지금 음성 녹취**를 누르면 처리됩니다.
- **중복 방지**: 같은 녹음은 한 번만 세션으로 만들어집니다. 업로드가 재시도되어도 중복되지 않습니다.
- **앱처럼 설치**: 휴대폰 브라우저의 "홈 화면에 추가"로 설치하면 전체 화면으로 열립니다.

**알아두실 점**
- 휴대폰 브라우저는 화면이 꺼지면 녹음을 멈춥니다. 녹음 중에는 화면을 켜 두세요 (화면 꺼짐 방지를 요청합니다). 화면이 꺼지지 않는 백그라운드 녹음은 네이티브 앱이 필요합니다.
- 휴대폰은 HTTPS로 접속해야 마이크를 쓸 수 있습니다. 처음 접속하면 자체 서명 인증서 경고가 나오니 "고급 → 계속 진행"을 선택하세요.
- 같은 네트워크 안에서만 동작합니다. 외부에서 쓰려면 HTTPS 터널(예: Cloudflare Tunnel)을 추가해야 합니다.
- 데스크톱 API는 같은 네트워크의 누구나 연결 코드로 기기를 추가할 수 있으므로, 연결 후에는 창을 닫아 두세요.

## 휴대폰에 설치하기 (설치형 앱, PWA)

BaroNote 휴대폰 화면은 설치 파일 없이 **홈 화면 앱**으로 설치할 수 있습니다. 앱스토어를 거치지 않고 전체 화면으로 실행됩니다.

1. 컴퓨터에서 `BaroNote-Mobile.vbs`를 실행하고, 받은 녹음 화면의 **휴대폰 연결**로 QR 코드를 띄웁니다.
2. 휴대폰에서 QR을 스캔해 `/mobile` 화면을 엽니다.
3. 설치:
   - **Android (Chrome)**: 화면 아래의 **앱 설치** 안내에서 "설치하기"를 누릅니다.
   - **iPhone (Safari)**: 하단 **공유** 버튼 → **홈 화면에 추가**를 선택합니다.

**알아두실 점**
- 설치와 마이크 사용에는 HTTPS가 필요합니다. 로컬 실행은 자체 서명 인증서를 쓰므로, 브라우저가 설치를 제안하지 않을 수 있습니다. 이 경우 휴대폰이 신뢰하는 인증서(또는 HTTPS 터널)를 쓰면 설치 안내가 나타납니다.
- 설치 후에는 앱 아이콘이 홈 화면에 생기며, 오프라인에서도 앱 화면이 열립니다. 녹음은 기기에 저장되었다가 연결되면 올라갑니다.

## Android 앱 설치 (APK, Board Masters와 같은 방식)

`.github/workflows/android.yml`이 Android 앱(APK)을 빌드해 **GitHub Releases**에 올립니다.

1. https://github.com/jh2deity-collab/BaroNote/releases 에서 최신 `BaroNote-<버전>.apk`를 휴대폰에서 내려받습니다.
2. 파일을 열어 설치합니다. 처음에는 **출처를 알 수 없는 앱 설치 허용**을 한 번 켜야 합니다.
3. 앱을 열고 **서버 주소**(HTTPS)와 6자리 연결 코드를 입력합니다. 서버 연결 방법은 아래 Pages 항목과 같습니다.

**릴리스 만들기**
- 버전 태그를 push하면 자동으로 빌드·게시됩니다: `git tag v1.0.0 && git push origin v1.0.0`
- 또는 Actions에서 **Android APK release → Run workflow**에 버전(예: `1.0.0`)을 입력하세요.

**서명 키 (선택)**: 저장소 Secrets에 `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`를 등록하면 정식 키로 서명합니다. 없으면 디버그 키로 서명되며, 설치와 테스트는 가능하지만 업데이트 배포에는 정식 키를 권장합니다. 키 파일은 저장소에 올리지 마세요.

## GitHub Pages 배포 (휴대폰 앱 설치 페이지)

`main` 브랜치에 push하면 `.github/workflows/pages.yml`이 휴대폰 앱과 설치 안내 페이지를 GitHub Pages에 배포합니다.

- 설치 안내: https://jh2deity-collab.github.io/BaroNote/install/
- 휴대폰 앱: https://jh2deity-collab.github.io/BaroNote/mobile/

**처음 한 번 설정**: 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 선택하세요.

Pages는 정적 호스팅이라 녹음 저장과 분석은 하지 않습니다. 휴대폰 앱은 **사용자의 BaroNote 서버**에 연결합니다.

1. 서버(`BaroNote-Mobile.vbs` 또는 `backend/`)를 실행합니다.
2. 서버를 HTTPS 주소로 공개합니다(예: Cloudflare Tunnel). 휴대폰 브라우저가 신뢰하는 인증서가 필요합니다.
3. 휴대폰 앱 첫 화면의 **서버 주소**에 그 HTTPS 주소를 입력하고, 데스크톱에 표시된 6자리 연결 코드를 입력합니다.

서버는 `https://jh2deity-collab.github.io` 출처의 요청을 허용합니다(`backend/app/config.py`의 `cors_origins`).

## 키 없이 사용하기 (오프라인 모드)

키가 없어도 앱의 전체 흐름을 쓸 수 있습니다. 세 가지 경로가 각각 실제로 동작합니다.

| 기능 | 키 없음 | 키 있음 |
|---|---|---|
| 실시간 받아 적기 | 브라우저 음성 인식 (Chrome · Edge, 한국어) | Deepgram 스트리밍 + 자동 화자 분리 |
| 녹취문 분석 | 로컬 규칙 엔진 (결정, 액션, 회의 일시·장소) | OpenAI 구조화 분석 |
| 녹음 파일 업로드 | 지원 안 함 (녹취에 Deepgram 필요) → 녹취문 붙여넣기 사용 | Deepgram 화자 분리 녹취 |

- **실시간**: 말하는 사람을 "나 / 상대방" 버튼으로 전환하면 화자가 구분됩니다. 상대방 이름을 입력하면 참여자로 기록됩니다.
- **녹취문 붙여넣기**: 화상회의 자막이나 메모를 `이름: 내용` 형식으로 붙여넣으면 화자별로 나뉘어 분석됩니다.
- **로컬 규칙 엔진**은 문장에 실제로 적힌 내용만 근거로 삼습니다. 요일과 시각이 명시된 회의, 확정 표현, 명시적 약속만 추출하고, 애매한 내용은 제안하지 않습니다. 정확도는 OpenAI 분석보다 낮습니다.

현재 모드는 사이드바 하단과 `GET /api/health`의 `mode` 값으로 확인할 수 있습니다 (`offline` · `hybrid` · `cloud`).

## 실시간 녹취 흐름

1. 브라우저가 세션을 만들고 `/ws/live/{id}`에 연결합니다. 첫 메시지로 샘플레이트를 알립니다.
2. AudioWorklet이 마이크(선택적으로 탭 오디오)를 16비트 PCM 프레임으로 바꿔 전송합니다.
3. 백엔드가 같은 프레임을 Deepgram 스트리밍 연결로 전달합니다. 화자 분리와 중간 결과(interim)가 켜져 있습니다.
4. 중간 결과는 화면에 흐리게 표시되고, 확정된 발화(final)는 DB에 저장되며 화면에 고정됩니다.
5. 종료하면 남은 발화를 마무리하고, 분석(`POST /api/sessions/{id}/analyze`)을 실행해 요약과 제안을 만듭니다.

연결이 끊겨도 이미 확정된 발화는 저장되어 있습니다.

## 주요 기능

- **실시간 캡처**: 마이크 + (선택) 탭 오디오, 파형 표시, 중간/확정 녹취, 의도 키워드 하이라이트
- **받은 녹음**: `.wav .mp3 .m4a .webm` 업로드 → 화자 분리 녹취 → 분석
- **세션 리뷰**: 3줄 요약, 결정 사항, 화자별 녹취, 화자 → 참여자 매핑, 녹취 검색, Markdown 내보내기
- **Agent Hub**: 액션 카드(메일, 견적, 할 일, 일정) → `Approve & Sync`, 같은 참여자와의 이전 대화 맥락
- **캘린더 · 할 일**: 승인 항목 집계, `.ics` 내보내기
- **검색**: ⌘/Ctrl + K 자연어 검색 (예: "지난달 가격 이야기한 통화")

## 테스트

```bash
cd backend
pip install -r requirements-dev.txt
pytest -q
```

테스트는 임시 DB를 쓰고, Deepgram·OpenAI 호출은 모두 가짜 클라이언트로 대체하므로 키와 네트워크가 필요 없습니다. 실제 provider 연결은 테스트하지 않습니다.

## API 개요

| Method | Path | 설명 |
|---|---|---|
| GET/POST | `/api/sessions` | 세션 목록(페이지네이션) / 생성 |
| GET/PATCH/DELETE | `/api/sessions/{id}` | 상세 / 제목·참여자 수정 / 삭제 |
| WS | `/ws/live/{id}` | 실시간 녹취 스트림 |
| POST | `/api/sessions/{id}/upload` | 녹음 파일 업로드 + 화자 분리 녹취 |
| POST | `/api/sessions/{id}/segments` | 녹취문 직접 붙여넣기 |
| PATCH | `/api/sessions/{id}/speakers` | 화자 라벨 → 이름 매핑 |
| POST | `/api/sessions/{id}/analyze` | 분석 (요약, 결정, 액션, 일정, 태그) |
| POST | `/api/actions/items/{id}/approve` · `/api/actions/events/{id}/approve` | Approve & Sync |
| GET | `/api/calendar/events` · `/api/calendar/tasks` · `/api/calendar/export.ics` | 아젠다 · ICS |
| GET | `/api/search?q=` | 자연어 검색 |
| GET/POST | `/api/contacts` | 참여자 디렉터리 |
| GET | `/api/health` | 키 설정 상태 (`ready` 여부) |

## 알려진 한계

- 실제 Deepgram·OpenAI 연결과 마이크 녹음은 키가 있는 환경에서 한 번 직접 확인해야 합니다. 자동 테스트는 provider를 가짜로 대체합니다.
- 벡터 검색은 문자 n-gram 해시 임베딩입니다. 의미 검색 품질을 높이려면 임베딩 모델과 pgvector가 필요합니다.
- 화자 이름을 바꿔도 이미 생성된 요약 문장은 다시 분석하기 전까지 갱신되지 않습니다.
- 인증, 멀티 유저, 권한 관리는 없습니다. 한 사람이 쓰는 로컬 앱입니다.

## 라이선스

Copyright © 2026 SNPE.Inc. 이 프로젝트는 [MIT 라이선스](LICENSE)로 배포됩니다.
