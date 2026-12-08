import { BellOutlined } from '@ant-design/icons';
import { Badge, Button, Empty, List, Popover, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '../api';
import { useAuth } from '../auth';
import { fromNow } from '../time';

interface Notice {
  notif_id: number;
  kind: string;
  title: string;
  content: string;
  res_id: number | null;
  is_read: boolean;
  created_at: string;
}

const KIND_COLOR: Record<string, string> = {
  offer: '#8a713e', remind: '#427480', review: '#176451', revoked: '#8c685c', violation: '#ba4842', suspension: '#ba4842', cert: '#23745b', waitlist: '#a36b1f',
};

export default function NotificationBell() {
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setItems(await get<Notice[]>('/api/notifications'));
    } finally {
      setLoading(false);
    }
  };
  const readAll = async () => {
    await post('/api/notifications/read', {});
    await Promise.all([load(), refresh()]);
  };
  const clickItem = async (n: Notice) => {
    if (!n.is_read) await post('/api/notifications/read', { ids: [n.notif_id] });
    setOpen(false);
    void refresh();
    if (n.kind === 'review' && me && (me.role === 'lab_admin' || me.role === 'sys_admin')) nav('/manage/reviews');
    else if (n.kind === 'cert') nav('/my/certs');
    else if (n.kind === 'violation' || n.kind === 'suspension') nav('/my/credit');
    else if (n.res_id) nav(`/my/reservations?open=${n.res_id}`);
  };

  const content = (
    <div style={{ width: 'min(360px, calc(100vw - 56px))' }}>
      <div className="notice-head">
        <span>通知</span>
        <Button type="link" size="small" onClick={readAll} disabled={!me?.unread}>
          全部标为已读
        </Button>
      </div>
      <List
        loading={loading}
        dataSource={items}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无通知" /> }}
        style={{ maxHeight: 420, overflow: 'auto' }}
        renderItem={(n) => (
          <List.Item className={`notice-item ${n.is_read ? 'read' : ''}`} onClick={() => clickItem(n)}>
            <div className="notice-dot" style={{ background: n.is_read ? '#d1d5db' : KIND_COLOR[n.kind] ?? '#176451' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="notice-title">
                <span>{n.title}</span>
                <span className="notice-time">{fromNow(n.created_at)}</span>
              </div>
              <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ marginBottom: 0, fontSize: 13 }}>
                {n.content}
              </Typography.Paragraph>
            </div>
          </List.Item>
        )}
      />
    </div>
  );

  return (
    <Popover
      content={content}
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) void load();
      }}
    >
      <Badge count={me?.unread ?? 0} size="small" offset={[-2, 4]}>
        <Button type="text" shape="circle" icon={<BellOutlined style={{ fontSize: 18 }} />} aria-label="通知" />
      </Badge>
    </Popover>
  );
}
