/**
 * 사이트 전용 숙소지도 키 (메이 2026-12-12): 사이트(Vercel)에 MAYMAP_STUDIO_KEY 설정이 없어 지도·오늘 터진 릴스가 11월 자료로
 * 나왔다. 숙소지도가 따로 받는 키라, 새면 숙소지도의 STUDIO_KEY_SITE만 바꾸면 된다.
 * 서버 길(/api/stay-map, /api/travel-map)에서만 불러온다 — 수강생 브라우저로 가는 코드에서 import 하지 말 것.
 */
const SITE_KEY = "site_FzE2aHVC6zw-6pZbfI37z6_ugB4bbIfNo4eVRvH8Dmg";

if (!process.env.MAYMAP_STUDIO_KEY) process.env.MAYMAP_STUDIO_KEY = SITE_KEY;
