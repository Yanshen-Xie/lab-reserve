import { Tag } from 'antd';
import type { StatusInfo } from '../constants';

export default function StatusTag({ map, value }: { map: Record<string, StatusInfo>; value: string }) {
  const s = map[value] ?? { label: value, color: 'default' };
  return (
    <Tag className={`status-tag status-${value}`} color={s.color} bordered={false} style={{ marginInlineEnd: 0 }}>
      <i className="status-dot" />
      {s.label}
    </Tag>
  );
}
