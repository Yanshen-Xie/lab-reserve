import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, Button, Space, Spin, Tooltip } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAsync } from '../hooks';
import { get } from '../api';
import { RES_STATUS, WEEKDAY } from '../constants';
import { dayAt, minutesText, now, toMinutes, tz, type Dayjs } from '../time';

export interface ScheduleItem {
  res_id: number;
  start_at: string;
  end_at: string;
  status: string;
  mine: boolean;
  user_name: string | null;
  purpose: string | null;
  waiting: number;
}
interface Downtime {
  downtime_id: number;
  start_at: string;
  end_at: string;
  reason: string;
}
interface OpenHour {
  weekday: number;
  open_time: string;
  close_time: string;
}
export interface ScheduleDevice {
  device_id: number;
  status: string;
  slot_step_min: number;
  min_slot_min: number;
  max_slot_min: number;
  max_advance_days: number;
  qualified: boolean;
}

interface Props {
  device: ScheduleDevice;
  reloadKey?: number;
  onSelect: (start: Dayjs, end: Dayjs) => void;
  onWaitlist: (item: ScheduleItem) => void;
  onOpenMine: (resId: number) => void;
}

const PX_PER_MIN = 0.9; // 每分钟的像素高度
const ACTIVE = new Set(['pending', 'offered', 'approved', 'in_use']);

interface Sel {
  day: number; // 0–6
  anchor: number; // 按下时的分钟
  start: number;
  end: number;
}

export default function WeekSchedule({ device, reloadKey, onSelect, onWaitlist, onOpenMine }: Props) {
  const [weekStart, setWeekStart] = useState(() => now().startOf('isoWeek').format('YYYY-MM-DD'));
  const { data: response, loading, error, reload } = useAsync(async () => ({
    deviceId: device.device_id,
    weekStart,
    schedule: await get<{ items: ScheduleItem[]; downtimes: Downtime[]; openHours: OpenHour[] }>(
      `/api/devices/${device.device_id}/schedule`, { from: weekStart, days: 7 },
    ),
  }), [device.device_id, weekStart, reloadKey]);
  const data = response?.weekStart === weekStart && response.deviceId === device.device_id ? response.schedule : undefined;
  const [sel, setSelState] = useState<Sel | null>(null);
  const [hover, setHover] = useState<Sel | null>(null);
  const selRef = useRef<Sel | null>(null);
  const setSel = (s: Sel | null) => {
    selRef.current = s;
    setSelState(s);
  };
  const [, setTick] = useState(0);
  const colsRef = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    setHover(null);
    setSel(null);
  }, [weekStart, device.device_id, reloadKey]);

  // 每分钟刷新一次"当前时间"红线
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const step = device.slot_step_min;
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => dayAt(weekStart, i * 1440)), [weekStart]);
  const hoursByDay = useMemo(() => {
    const m = new Map<number, { open: number; close: number }>();
    data?.openHours.forEach((h) => m.set(h.weekday, { open: toMinutes(h.open_time), close: toMinutes(h.close_time) }));
    return m;
  }, [data]);

  // 纵轴范围：一周中最早开门到最晚关门，按整点取整
  const [rangeStart, rangeEnd] = useMemo(() => {
    const opens = [...hoursByDay.values()];
    if (opens.length === 0) return [8 * 60, 22 * 60];
    return [Math.floor(Math.min(...opens.map((h) => h.open)) / 60) * 60, Math.ceil(Math.max(...opens.map((h) => h.close)) / 60) * 60];
  }, [hoursByDay]);
  const height = (rangeEnd - rangeStart) * PX_PER_MIN;
  const y = (min: number) => (min - rangeStart) * PX_PER_MIN;

  const t0 = now();
  const lastDay = t0.startOf('day').add(device.max_advance_days, 'day');
  const canPrev = dayAt(weekStart, 0).isAfter(t0.startOf('isoWeek').subtract(8, 'week'));
  const canNext = dayAt(weekStart, 7 * 1440).isBefore(lastDay.add(1, 'day'));
  const disabled = device.status !== 'available';

  // 某天某分钟对应的时刻
  const at = (day: number, min: number) => days[day].add(min, 'minute');

  // 落在某天的块（裁剪到当天）
  const blocksOfDay = (day: number) => {
    const dStart = days[day];
    const dEnd = dStart.add(1, 'day');
    const clip = (s: string, e: string) => {
      const a = tz(s);
      const b = tz(e);
      if (!b.isAfter(dStart) || !a.isBefore(dEnd)) return null;
      return {
        from: Math.max(a.diff(dStart, 'minute'), rangeStart),
        to: Math.min(b.diff(dStart, 'minute'), rangeEnd),
      };
    };
    return {
      items: (data?.items ?? []).map((it) => ({ it, r: clip(it.start_at, it.end_at) })).filter((x) => x.r),
      downs: (data?.downtimes ?? []).map((dt) => ({ dt, r: clip(dt.start_at, dt.end_at) })).filter((x) => x.r),
    };
  };

  // 校验一个选择，返回不合法的原因
  const check = (s: Sel): string | null => {
    const h = hoursByDay.get(s.day + 1);
    if (!h) return '当天不开放';
    if (s.start < h.open || s.end > h.close) return `开放时间 ${minutesText(h.open)}–${minutesText(h.close)}`;
    if (!at(s.day, s.start).isAfter(now())) return '不能选择已过去的时间';
    if (at(s.day, s.start).isAfter(now().add(device.max_advance_days, 'day'))) return `最多提前 ${device.max_advance_days} 天`;
    const len = s.end - s.start;
    if (len < device.min_slot_min) return `至少 ${device.min_slot_min} 分钟`;
    if (len > device.max_slot_min) return `最多 ${device.max_slot_min} 分钟`;
    const { items, downs } = blocksOfDay(s.day);
    if (items.some((x) => ACTIVE.has(x.it.status) && x.r!.from < s.end && x.r!.to > s.start)) return '与已有预约重叠';
    if (downs.some((x) => x.r!.from < s.end && x.r!.to > s.start)) return '与停机维护重叠';
    return null;
  };

  const minuteAt = (day: number, clientY: number) => {
    const el = colsRef.current[day];
    if (!el) return rangeStart;
    const rect = el.getBoundingClientRect();
    const m = rangeStart + (clientY - rect.top) / PX_PER_MIN;
    return Math.max(rangeStart, Math.min(rangeEnd, m));
  };

  const onMouseDown = (day: number, e: React.MouseEvent) => {
    setHover(null);
    if (!device.qualified || disabled || e.button !== 0 || !hoursByDay.get(day + 1)) return;
    const m = Math.floor(minuteAt(day, e.clientY) / step) * step;
    const end = Math.min(m + Math.max(device.min_slot_min, step), rangeEnd);
    setSel({ day, anchor: m, start: m, end });
    e.preventDefault();
  };

  useEffect(() => {
    if (!sel) return;
    const move = (e: MouseEvent) => {
      const s = selRef.current;
      if (!s) return;
      const m = minuteAt(s.day, e.clientY);
      if (m >= s.anchor) {
        const end = Math.max(Math.ceil(m / step) * step, s.anchor + step);
        setSel({ ...s, start: s.anchor, end: Math.min(end, rangeEnd) });
      } else {
        setSel({ ...s, start: Math.floor(m / step) * step, end: s.anchor + step });
      }
    };
    const up = () => {
      const s = selRef.current;
      setSel(null);
      if (!s) return;
      // 单击（没怎么拖动）时按最短时长生成一个时段
      const fixed = s.end - s.start < device.min_slot_min ? { ...s, end: s.start + device.min_slot_min } : s;
      if (!check(fixed)) onSelect(at(fixed.day, fixed.start), at(fixed.day, fixed.end));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up, { once: true });
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel !== null]);

  const hourMarks: number[] = [];
  for (let m = rangeStart; m <= rangeEnd; m += 30) hourMarks.push(m);

  const preview = !sel && hover;
  const previewError = preview && check(preview);
  const selErr = sel ? check(sel) : null;
  const todayIdx = days.findIndex((d) => d.isSame(t0, 'day'));
  const nowMin = t0.diff(t0.startOf('day'), 'minute');

  return (
    <div className="ws">
      <div className="ws-toolbar">
        <Space>
          <Button aria-label="上一周" icon={<LeftOutlined />} disabled={!canPrev} onClick={() => setWeekStart(dayAt(weekStart, -7 * 1440).format('YYYY-MM-DD'))} />
          <Button onClick={() => setWeekStart(now().startOf('isoWeek').format('YYYY-MM-DD'))}>本周</Button>
          <Button aria-label="下一周" icon={<RightOutlined />} disabled={!canNext} onClick={() => setWeekStart(dayAt(weekStart, 7 * 1440).format('YYYY-MM-DD'))} />
          <span style={{ fontWeight: 600, marginLeft: 6 }}>
            {days[0].format('YYYY年M月D日')} – {days[6].format('M月D日')}
          </span>
          {loading && <Spin size="small" />}
        </Space>
        <div className="ws-legend">
          <span><i className="mine" />我的预约</span>
          <span><i className="other" />已被占用</span>
          <span><i className="pending" />待审批</span>
          <span><i className="down" />停机维护</span>
          <span><i className="closed" />不开放</span>
        </div>
      </div>
      {error && <Alert type="error" showIcon message="排期加载失败" action={<Button onClick={reload}>重试</Button>} />}
      {disabled && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="设备当前不可预约，排期仅供查看" />}
      {!disabled && !device.qualified && (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="你还没有这台设备要求的操作资质，可以查看排期，但无法预约。请先到“操作资质”申请。" />
      )}
      <div className="ws-scroll"><div className="ws-grid">
        <div className="ws-head" />
        {days.map((d, i) => (
          <div key={i} className={`ws-head ${i === todayIdx ? 'today' : ''}`}>
            {WEEKDAY[i + 1]}
            <small>{d.format('M/D')}{i === todayIdx ? ' 今天' : ''}</small>
          </div>
        ))}
        <div className="ws-times" style={{ height }}>
          {hourMarks.filter((m) => m % 60 === 0).map((m) => (
            <div key={m} className="ws-time" style={{ top: y(m) }}>{m === rangeStart || m === rangeEnd ? '' : minutesText(m)}</div>
          ))}
        </div>
        {days.map((d, i) => {
          const h = hoursByDay.get(i + 1);
          const { items, downs } = blocksOfDay(i);
          const isPastDay = d.add(1, 'day').isBefore(t0) || d.add(1, 'day').isSame(t0);
          return (
            <div
              key={i}
              ref={(el) => (colsRef.current[i] = el)}
              className={`ws-col ${!h || disabled ? 'closed-day' : ''}`}
              style={{ height }}
              onMouseDown={(e) => onMouseDown(i, e)}
              onMouseLeave={() => setHover(null)}
              onMouseMove={(event) => {
                if (sel || disabled || !device.qualified || !h || (event.target as Element).closest('.ws-block')) {
                  setHover(null);
                  return;
                }
                const start = Math.floor(minuteAt(i, event.clientY) / step) * step;
                if (hover?.day !== i || hover.start !== start) {
                  setHover({ day: i, anchor: start, start, end: start + device.min_slot_min });
                }
              }}
            >
              {hourMarks.map((m) => (
                <div key={m} className={`ws-line ${m % 60 ? 'half' : ''}`} style={{ top: y(m) }} />
              ))}
              {!h && <div className="ws-closed" style={{ top: 0, height }} />}
              {h && h.open > rangeStart && <div className="ws-closed" style={{ top: 0, height: y(h.open) }} />}
              {h && h.close < rangeEnd && <div className="ws-closed" style={{ top: y(h.close), height: height - y(h.close) }} />}
              {isPastDay && <div className="ws-past" style={{ height }} />}
              {i === todayIdx && nowMin > rangeStart && (
                <>
                  <div className="ws-past" style={{ height: Math.min(y(nowMin), height) }} />
                  {nowMin < rangeEnd && <div className="ws-now" style={{ top: y(nowMin) }} />}
                </>
              )}
              {downs.map(({ dt, r }) => (
                <Tooltip key={`d${dt.downtime_id}`} title={`停机维护：${dt.reason}`}>
                  <div className="ws-block down" style={{ top: y(r!.from), height: (r!.to - r!.from) * PX_PER_MIN - 2 }}
                    onMouseDown={(e) => e.stopPropagation()}>
                    <div className="t">停机维护</div>
                    <div>{dt.reason}</div>
                  </div>
                </Tooltip>
              ))}
              {items.map(({ it, r }) => {
                const cls = it.status === 'completed' ? 'completed'
                  : it.status === 'pending' ? 'pending'
                  : it.status === 'offered' ? 'offered'
                  : it.status === 'in_use' ? 'in_use'
                  : it.mine ? 'mine' : 'other';
                const label = it.mine ? `我的 · ${RES_STATUS[it.status]?.label}` : it.user_name ?? '已被占用';
                const hgt = (r!.to - r!.from) * PX_PER_MIN - 2;
                const tip = (
                  <div>
                    <div>{tz(it.start_at).format('HH:mm')}–{tz(it.end_at).format('HH:mm')} · {RES_STATUS[it.status]?.label}</div>
                    {it.user_name && <div>预约人：{it.user_name}</div>}
                    {it.purpose && <div>用途：{it.purpose}</div>}
                    {it.waiting > 0 && <div>{it.waiting} 人候补中</div>}
                    {!it.mine && ACTIVE.has(it.status) && device.qualified && !disabled && <div style={{ opacity: 0.8 }}>点击可加入候补</div>}
                  </div>
                );
                return (
                  <Tooltip key={it.res_id} title={tip}>
                    <div
                      className={`ws-block ${cls}`}
                      style={{ top: y(r!.from), height: hgt }}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        if (it.mine) onOpenMine(it.res_id);
                        else if (ACTIVE.has(it.status) && device.qualified && !disabled && tz(it.start_at).isAfter(now())) onWaitlist(it);
                      }}
                    >
                      <div className="t">{tz(it.start_at).format('HH:mm')}–{tz(it.end_at).format('HH:mm')}</div>
                      {hgt > 30 && <div>{label}</div>}
                      {it.waiting > 0 && <span className="wait">候补 {it.waiting}</span>}
                    </div>
                  </Tooltip>
                );
              })}
              {preview && preview.day === i && (
                <div className={`ws-preview ${previewError ? 'bad' : ''}`}
                  style={{ top: y(preview.start), height: Math.max(24, device.min_slot_min * PX_PER_MIN - 2) }}>
                  {previewError || `${minutesText(preview.start)}–${minutesText(preview.end)}`}
                </div>
              )}
              {sel && sel.day === i && (
                <div className={`ws-sel ${selErr ? 'bad' : ''}`} style={{ top: y(sel.start), height: (sel.end - sel.start) * PX_PER_MIN - 2 }}>
                  {minutesText(sel.start)}–{minutesText(sel.end)}
                  <div style={{ fontWeight: 400 }}>{selErr ?? `${sel.end - sel.start} 分钟`}</div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
      <div className="ws-tip">
        在空白处按住鼠标上下拖动选择时段（按 {step} 分钟对齐，单次 {device.min_slot_min}–{device.max_slot_min} 分钟），松开后确认预约；点击别人的预约可以加入候补。
      </div>
    </div>
  );
}
