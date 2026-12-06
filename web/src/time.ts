import dayjs, { type Dayjs } from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import isoWeek from 'dayjs/plugin/isoWeek';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isoWeek);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

/** 业务时区：开放时间、排期都按北京时间显示，与浏览器所在时区无关 */
export const TZ = 'Asia/Shanghai';

// 与服务器时钟的偏差（毫秒），登录后用 /api/meta 返回的数据库时间校准，保证"现在"与后端一致
let offsetMs = 0;
export function syncServerTime(serverIso?: string) {
  if (serverIso) offsetMs = new Date(serverIso).getTime() - Date.now();
}

export const tz = (v?: string | number | Date | Dayjs) => dayjs(v).tz(TZ);
export const now = () => dayjs(Date.now() + offsetMs).tz(TZ);

/** 某天（YYYY-MM-DD）零点之后若干分钟的时刻 */
export const dayAt = (date: string, minutes: number) => dayjs.tz(`${date} 00:00`, TZ).add(minutes, 'minute');

export const fmt = (v?: string | null, f = 'MM-DD HH:mm') => (v ? tz(v).format(f) : '—');
export const fmtDateTime = (v?: string | null) => fmt(v, 'YYYY-MM-DD HH:mm');
export function fmtRange(start: string, end: string) {
  const s = tz(start);
  const e = tz(end);
  const endText = e.diff(s.startOf('day'), 'minute') === 1440 ? '24:00' : e.format('HH:mm');
  return `${s.format('M月D日 ddd HH:mm')}–${endText}`;
}
export const fromNow = (v: string) => tz(v).from(now());

/** "HH:MM" 转为一天中的分钟数（支持 24:00） */
export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const minutesText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export { dayjs };
export type { Dayjs };
