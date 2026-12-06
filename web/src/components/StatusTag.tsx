import { Tag } from 'antd';
import type { StatusInfo } from '../constants';

export default function StatusTag({ map, value }: { map: Record<string, StatusInfo>; value: string }) {
  const s = map[value] ?? { label: value, color: 'default' };
  return (
    <Tag color={s.color} bordered={false} style={{ marginInlineEnd: 0 }}>
      {s.label}
    </Tag>
  );
}
