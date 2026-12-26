import { ArrowRightOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Select } from 'antd';
import { useState } from 'react';
import { get } from '../api';
import { useAsync } from '../hooks';
import { minutesText, tz, type Dayjs } from '../time';

interface Props {
  device: { device_id: number; min_slot_min: number; max_slot_min: number; slot_step_min: number };
  reloadKey: number;
  onSelect: (start: Dayjs, end: Dayjs) => void;
}

interface Slot {
  start_at: string;
  end_at: string;
  lost_minutes: number;
}

export default function SlotSuggestions({ device, reloadKey, onSelect }: Props) {
  const [minutes, setMinutes] = useState(device.min_slot_min);
  const options = [];
  for (let m = device.min_slot_min; m <= device.max_slot_min; m += device.slot_step_min) {
    options.push({ value: m, label: m + ' 分钟' });
  }
  const { data, loading, error, reload } = useAsync(async () => ({
    minutes,
    slots: await get<Slot[]>(`/api/devices/${device.device_id}/recommendations`, { minutes }),
  }), [device.device_id, minutes, reloadKey]);

  return (
    <section className="suggestions" aria-label="推荐时段">
      <div className="suggestions-heading">
        <h2>近期可约</h2>
        <Select aria-label="实验时长" value={minutes} options={options} onChange={setMinutes} />
        <Button type="text" aria-label="刷新推荐时段" icon={<ReloadOutlined spin={loading} />} onClick={reload} />
      </div>
      <div className="suggestions-list" aria-live="polite">
        {loading || (!error && data?.minutes !== minutes) ? '正在查询空档…'
          : error ? '查询失败，请刷新或使用周排期'
          : !data?.slots.length ? '近七天没有符合当前条件的时段，可调整时长或查看周排期。'
          : data.slots.map((slot) => {
            const start = tz(slot.start_at);
            const end = tz(slot.end_at);
            const endText = minutesText(end.diff(start.startOf('day'), 'minute'));
            return (
              <button key={slot.start_at} onClick={() => onSelect(start, end)}>
                <span>{start.format('M月D日 ddd')}</span>
                <strong>{start.format('HH:mm')}–{endText}</strong>
                <ArrowRightOutlined aria-hidden />
              </button>
            );
          })}
      </div>
    </section>
  );
}
