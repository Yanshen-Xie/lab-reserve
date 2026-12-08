import { Grid, Segmented, Space, Table, Tabs } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { get } from '../api';
import PageHeader from '../components/PageHeader';
import ReservationDrawer from '../components/ReservationDrawer';
import ResActionButtons from '../components/ResActionButtons';
import StatusTag from '../components/StatusTag';
import { useResActions } from '../components/useResActions';
import { RES_STATUS } from '../constants';
import { useAsync } from '../hooks';
import { fmtDateTime, fmtRange, tz } from '../time';

export default function MyReservations() {
  const screens = Grid.useBreakpoint();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<'upcoming' | 'history'>('upcoming');
  const [status, setStatus] = useState<string>('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const { data, loading, reload } = useAsync(
    () => get('/api/reservations/mine', { scope, status: status || undefined, page, pageSize: 10 }),
    [scope, status, page],
  );
  const actions = useResActions(() => void reload());

  // 从通知点进来时直接打开对应预约
  useEffect(() => {
    const o = params.get('open');
    if (o) {
      setOpen(Number(o));
      params.delete('open');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  const statusOptions =
    scope === 'upcoming'
      ? ['', 'offered', 'pending', 'approved', 'in_use']
      : ['', 'completed', 'cancelled', 'no_show', 'rejected', 'revoked', 'expired'];
  const statusFilter = (
    <Segmented
      size="small"
      value={status}
      onChange={(v) => {
        setStatus(v as string);
        setPage(1);
      }}
      options={statusOptions.map((s) => ({ value: s, label: s ? RES_STATUS[s].label : '全部' }))}
    />
  );

  return (
    <>
      <PageHeader title="我的预约" desc="签到在开始前 15 分钟到开始后 15 分钟之间进行；开始前 2 小时内取消会记一次临近取消。" />
      <div className="table-card" style={{ padding: '4px 16px 16px' }}>
        <Tabs
          activeKey={scope}
          onChange={(k) => {
            setScope(k as 'upcoming' | 'history');
            setStatus('');
            setPage(1);
          }}
          items={[{ key: 'upcoming', label: '进行中与待开始' }, { key: 'history', label: '历史记录' }]}
          tabBarExtraContent={screens.md ? statusFilter : undefined}
        />
        {!screens.md && <div style={{ overflowX: 'auto', marginBottom: 12 }}>{statusFilter}</div>}
        <Table<any>
          rowKey="res_id"
          loading={loading}
          dataSource={data?.items}
          scroll={{ x: 1060 }}
          onRow={(r) => ({ onClick: () => setOpen(r.res_id), style: { cursor: 'pointer' } })}
          pagination={{ current: page, pageSize: 10, total: data?.total, onChange: setPage, showTotal: (t) => `共 ${t} 条` }}
          columns={[
            {
              title: '设备',
              render: (_, r: any) => (
                <div>
                  <a onClick={(e) => { e.stopPropagation(); nav(`/devices/${r.device_id}`); }}>{r.device_name}</a>
                  <div className="muted" style={{ fontSize: 12 }}>{r.lab_name} · {r.room}</div>
                </div>
              ),
            },
            { title: '时段', width: 220, render: (_, r: any) => <span style={{ whiteSpace: 'nowrap' }}>{fmtRange(r.start_at, r.end_at)}</span> },
            { title: '用途', dataIndex: 'purpose', ellipsis: true, width: 220 },
            {
              title: '状态',
              width: 140,
              render: (_, r: any) => (
                <Space direction="vertical" size={2}>
                  <StatusTag map={RES_STATUS} value={r.status} />
                  {r.status === 'offered' && <span style={{ fontSize: 12, color: '#8a713e' }}>{tz(r.offer_expires_at).format('HH:mm')} 前确认</span>}
                  {r.check_in_at && r.status !== 'in_use' && r.check_out_at && (
                    <span className="muted" style={{ fontSize: 12 }}>
                      实际 {tz(r.check_in_at).format('HH:mm')}–{tz(r.check_out_at).format('HH:mm')}
                    </span>
                  )}
                </Space>
              ),
            },
            { title: '提交时间', dataIndex: 'created_at', width: 180, render: fmtDateTime, responsive: ['xl'] },
            { title: '操作', width: 200, render: (_, r: any) => <ResActionButtons r={r} actions={actions} /> },
          ]}
        />
      </div>
      <ReservationDrawer resId={open} onClose={() => setOpen(null)} />
    </>
  );
}
