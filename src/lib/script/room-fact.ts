/** 「최대 6인 객실 · 싱글침대 2개」 같은 객실 구성 줄 (특징이 아니라 객실 정보). */
export function isRoomFact(text: string): boolean {
  return /최대\s*\d+\s*인\s*객실|싱글침대|더블침대|퀸침대|킹침대|트윈침대|침대\s*\d+\s*개/.test(text);
}
