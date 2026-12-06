import { Button, Space, Tooltip } from 'antd';
import { now, tz } from '../time';
import { useResActions, type ResLike } from './useResActions';

export default function ResActionButtons({ r, actions, size = 'small' }: { r: ResLike; actions: ReturnType<typeof useResActions>; size?: 'small' | 'middle' }) {
  const c = actions.can(r);
  return (
    <Space size={6} wrap onClick={(e) => e.stopPropagation()}>
      {c.accept && (
        <>
          <Button size={size} type="primary" onClick={() => actions.accept(r)}>确认名额</Button>
          <Button size={size} onClick={() => actions.decline(r)}>放弃</Button>
        </>
      )}
      {c.checkIn && <Button size={size} type="primary" onClick={() => actions.checkIn(r)}>签到</Button>}
      {c.checkInSoon && tz(r.start_at).isSame(now(), 'day') && (
        <Tooltip title="开始前 15 分钟内可以签到">
          <Button size={size} disabled>{tz(r.start_at).subtract(15, 'minute').format('HH:mm')} 起可签到</Button>
        </Tooltip>
      )}
      {c.checkOut && <Button size={size} type="primary" ghost onClick={() => actions.checkOut(r)}>签退</Button>}
      {c.cancel && <Button size={size} danger type="text" onClick={() => actions.cancel(r)}>取消</Button>}
    </Space>
  );
}
