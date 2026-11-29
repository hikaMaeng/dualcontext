# 프로젝트

프로젝트 하나가 독립된 DualContext 인스턴스다. 관리자 웹과 MCP는 같은 프로젝트의 Node 엔진을 쓴다. 각 컨테이너에서 PostgreSQL, 크롤러, 큐, 워커가 실행된다. 조사원·라우터·데이터셋·로그는 프로젝트 볼륨에 쌓인다. 외부 모델 주소와 키는 각 프로젝트에서 정한다.

## 생성과 접속

```sh
npm run project -- create research --name "Research"
npm run deploy -- dualcontext --project research
npm run project -- list
npm run project -- status research
npm run project -- open research
npm run --silent project -- mcp research
```

마지막 명령이 출력한 JSON을 클라이언트의 `mcp.json`에 등록한다. 실행 인자 `["…/scripts/projects/index.mjs", "stdio", "--project", "research"]`가 연결할 프로젝트를 정한다. 연결 중에는 같은 프로젝트를 사용한다. `augment_context`에는 질의와 선택 인자 `effort`, `size`를 넘긴다.

`--project`를 생략한 실행 설정은 기본 프로젝트 `dualcontext`에 연결한다. 지정한 프로젝트가 없거나 중지된 상태면 시작에 실패한다. 예전의 위치 인자 `stdio research`도 사용할 수 있다.

각 관리자 화면에 프로젝트 이름과 ID가 표시된다. `npm run project -- stop research`는 실행을 멈추고 데이터와 포트 예약을 보관한다. 다시 시작할 때는 배포 명령을 쓴다.

생성 시 실제 포트, Docker 네트워크와 호스트 경로를 확인한다. 프로젝트의 읽기 전용 워크스페이스에 문서를 두면 컨테이너의 `workspace/` 아래에 보인다. 기존 디렉터리를 쓰려면 `create`에 `--workspace`를 지정한다. 다른 프로젝트의 워크스페이스와 같은 경로, 상위 경로, 하위 경로는 등록할 수 없다.

Windows는 `%LOCALAPPDATA%\DualContext`에 설정과 비밀을 보관하며 WSL에서도 Windows CLI가 같은 파일을 사용한다. Linux와 macOS는 사용자 상태 디렉터리를 쓴다. 한 Docker 호스트에서 한 사용자 계정으로 운영한다. `status`가 알려 주는 `runtimeEnv`에 Git 토큰이나 워커 수를 적고 재배포한다. raw dotenv 형식이라 따옴표도 값의 일부가 된다. 모델과 Hugging Face 설정은 관리자 화면에서 관리한다.

## 릴리스와 기존 설치

- `npm run deploy dualcontext`는 기본 프로젝트 `dualcontext`의 배포 명령이다. 실행 중인 예전 설치는 먼저 `npm run project -- adopt`로 등록한다. 등록 시 컨테이너 이름·이미지·볼륨·네트워크·워크스페이스를 확인한다.
- 첫 운영 교체에서 서버를 멈추고 PostgreSQL 전용 유지보수 프로필로 볼륨 아카이브와 논리 덤프를 만든다. 논리 덤프를 빈 클러스터에 복원한 뒤 초기화 SQL을 다시 적용한다. 복원한 테이블의 행 수와 SQL 파일을 원본과 대조한 후 운영 볼륨을 계속 쓴다. 기존 URL과 `docker exec -i dualcontext … --stdio` 연결도 유지된다.
- 다른 프로젝트에서 검증한 이미지는 `npm run deploy -- dualcontext --project research --release sha256:<image-id>`로 적용한다. `npm run project -- rollback research`는 이전 이미지와 환경 스냅샷을 적용한다. 초기화 SQL이 다른 이미지는 기존 볼륨에 배포하거나 롤백할 수 없다. 데이터셋과 실행 이력은 현재 볼륨에 남는다.
- 배포가 실패하면 마지막 정상 릴리스로 돌아간다. 복구도 실패하면 진행 기록을 보존하므로 `status`에서 상태를 확인할 수 있다.

## 코드 경계

| 경로 | 계약 |
| --- | --- |
| [프로젝트 CLI](../../../scripts/projects/index.mjs) | 생성·상태·MCP·배포·중지·승계·롤백 진입점 |
| [상태](../../../scripts/projects/state/index.mjs) | 프로젝트별 원자 기록, 락, Windows 경로 변환 |
| [Compose 호출](../../../scripts/projects/docker/index.mjs) | 프로젝트·환경 고정, 컨테이너·볼륨·네트워크 소유권 확인 |
| [릴리스](../../../scripts/projects/release/index.mjs) | 이미지 고정, 헬스 확인, 전환·복구 |
| [백업](../../../scripts/projects/backup/index.mjs) | 유지보수 컨테이너, 콜드 아카이브, 논리 복원 검증 |
| [관리 API](../src/server/admin/index.ts) | `GET /api/admin/status`의 `project.id`, `project.name` |

프로젝트 사이에서 호스트의 메모리, CPU, 읽기 전용 이미지 레이어는 공유한다.
