import {
  AlertOutlined, AppstoreOutlined, AuditOutlined, CalendarOutlined, ClockCircleOutlined, ExperimentOutlined, FieldTimeOutlined,
  SafetyCertificateOutlined, SolutionOutlined, StopOutlined, ToolOutlined, WarningOutlined,
} from '@ant-design/icons';
import { Button, Card, Col, Empty, List, Row, Skeleton, Space, Tag, Typography } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { useAuth } from '../auth';
import Chart from '../components/Chart';
import PageHeader from '../components/PageHeader';
import ReservationDrawer from '../components/ReservationDrawer';
import ResActionButtons from '../components/ResActionButtons';
import StatusTag from '../components/StatusTag';
import { useResActions } from '../components/useResActions';
import { CREDIT_STATE, RES_STATUS } from '../constants';
import { useAsync } from '../hooks';
import { fmtRange, fromNow, now, tz } from '../time';

function Stat({ icon, color, bg, value, label, onClick }: { icon: ReactNode; color: string; bg: string; value: ReactNode; label: string; onClick?: () => void }) {
  return (
    <div className={`stat-card ${onClick ? 'clickable' : ''}`} onClick={onClick}>
      <div className="stat-icon" style={{ color, background: bg }}>{icon}</div>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}</div>
      </div>
    </div>
  );
}

function greeting() {
  const h = now().hour();
  return h < 6 ? '夜深了' : h < 11 ? '上午好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好';
}

export default function Dashboard() {
  const { me, isAdmin } = useAuth();
  return (
    <>
      <PageHeader title={`${greeting()}，${me?.name}`} desc={now().format('YYYY年M月D日 dddd')} />
      {isAdmin ? <AdminDashboard /> : <UserDashboard />}
    </>
  );
}

function UserDashboard() {
  const { me, meta } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState<number | null>(null);
  const up = useAsync(() => get('/api/reservations/mine', { scope: 'upcoming', pageSize: 20 }), []);
  const certs = useAsync(() => get('/api/certs/mine'), []);
  const devices = useAsync(() => get('/api/devices', { qualified: '1' }), []);
  const actions = useResActions(() => void up.reload());

  const items: any[] = up.data?.items ?? [];
  const offers = items.filter((r) => r.status === 'offered');
  const effective = (certs.data?.certs ?? []).filter((c: any) => c.effective);
  const expiring = effective.filter((c: any) => tz(c.expires_at).diff(now(), 'day') < 30);
  const credit = me!.credit;
  const threshold = meta?.params.suspend_threshold ?? 6;

  return (
    <>
      <div className="stat-grid">
        <Stat icon={<CalendarOutlined />} color="#2f5bea" bg="#eef2ff" value={items.filter((r) => r.status !== 'offered').length} label="待开始的预约" onClick={() => nav('/my/reservations')} />
        <Stat icon={<ClockCircleOutlined />} color="#7c3aed" bg="#f3e8ff" value={offers.length} label="待确认的候补名额" onClick={() => nav('/my/waitlist')} />
        <Stat icon={<SafetyCertificateOutlined />} color="#16a34a" bg="#e8f7ee" value={effective.length} label={expiring.length ? `有效操作证 · ${expiring.length} 张将到期` : '有效操作证'} onClick={() => nav('/my/certs')} />
        <Stat icon={<WarningOutlined />} color={credit.credit_state === 'good' ? '#0891b2' : '#dc2626'} bg={credit.credit_state === 'good' ? '#e0f7fa' : '#fee2e2'}
          value={<span>{credit.recent_points}<span className="muted" style={{ fontSize: 14 }}> / {threshold} 分</span></span>}
          label={CREDIT_STATE[credit.credit_state].label} onClick={() => nav('/my/credit')} />
      </div>

      <Row gutter={16}>
        <Col xs={24} xl={15}>
          {offers.length > 0 && (
            <Card title="候补名额待确认" style={{ marginBottom: 16, borderColor: '#ddd6fe' }} styles={{ header: { background: '#faf5ff' } }}>
              <List
                dataSource={offers}
                renderItem={(r: any) => (
                  <List.Item actions={[<ResActionButtons key="a" r={r} actions={actions} size="middle" />]}>
                    <List.Item.Meta
                      title={r.device_name}
                      description={<span>{fmtRange(r.start_at, r.end_at)} · <span style={{ color: '#7c3aed' }}>{fromNow(r.offer_expires_at)}截止确认</span></span>}
                    />
                  </List.Item>
                )}
              />
            </Card>
          )}
          <Card title="接下来的预约" extra={<a onClick={() => nav('/my/reservations')}>全部</a>}>
            {up.loading ? <Skeleton active /> : items.filter((r) => r.status !== 'offered').length === 0 ? (
              <Empty description="暂无预约">
                <Button type="primary" onClick={() => nav('/devices')}>去预约设备</Button>
              </Empty>
            ) : (
              <List
                dataSource={items.filter((r) => r.status !== 'offered').slice(0, 6)}
                renderItem={(r: any) => (
                  <List.Item style={{ cursor: 'pointer' }} onClick={() => setOpen(r.res_id)} actions={[<ResActionButtons key="a" r={r} actions={actions} />]}>
                    <List.Item.Meta
                      avatar={<div className="stat-icon" style={{ width: 40, height: 40, background: '#f1f5f9', color: '#334155' }}>
                        <div style={{ textAlign: 'center', lineHeight: 1.1 }}>
                          <div style={{ fontSize: 15, fontWeight: 600 }}>{tz(r.start_at).format('D')}</div>
                          <div style={{ fontSize: 11 }}>{tz(r.start_at).format('M月')}</div>
                        </div>
                      </div>}
                      title={<Space>{r.device_name}<StatusTag map={RES_STATUS} value={r.status} /></Space>}
                      description={<span>{fmtRange(r.start_at, r.end_at)} · {r.lab_name} {r.room}</span>}
                    />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <Card title="我可以预约的设备" extra={<a onClick={() => nav('/devices')}>设备库</a>}>
            {devices.loading ? <Skeleton active /> : (
              <List
                size="small"
                dataSource={(devices.data ?? []).filter((d: any) => d.status === 'available').slice(0, 7)}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有可预约的设备，先去申请操作资质吧" /> }}
                renderItem={(d: any) => (
                  <List.Item style={{ cursor: 'pointer' }} onClick={() => nav(`/devices/${d.device_id}`)}
                    extra={<Typography.Text type="secondary" style={{ fontSize: 12 }}>今日 {d.today_count} 个预约</Typography.Text>}>
                    <div>
                      <div style={{ fontWeight: 500 }}>{d.name}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{d.model} · {d.lab_name}</div>
                    </div>
                  </List.Item>
                )}
              />
            )}
          </Card>
          {expiring.length > 0 && (
            <Card title="证书到期提醒" style={{ marginTop: 16 }}>
              {expiring.map((c: any) => (
                <div key={c.cert_type_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
                  <span>{c.cert_name} {c.level} 级</span>
                  <Tag color="orange" bordered={false}>{tz(c.expires_at).format('M月D日')}到期</Tag>
                </div>
              ))}
            </Card>
          )}
        </Col>
      </Row>
      <ReservationDrawer resId={open} onClose={() => setOpen(null)} />
    </>
  );
}

function AdminDashboard() {
  const nav = useNavigate();
  const o = useAsync(() => get('/api/stats/overview'), []);
  const trend = useAsync(() => get('/api/stats/trend', { days: 30 }), []);
  const pending = useAsync(() => get('/api/manage/reservations', { status: 'pending', pageSize: 6 }), []);
  const v = o.data;

  const option = useMemo(() => {
    const rows: any[] = trend.data ?? [];
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, right: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
      grid: { left: 36, right: 12, top: 36, bottom: 24 },
      xAxis: { type: 'category', data: rows.map((r) => tz(r.day).format('M/D')), axisLine: { lineStyle: { color: '#d1d5db' } }, axisTick: { show: false } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f3f6' } } },
      series: [
        { name: '完成', type: 'bar', stack: 'a', data: rows.map((r) => r.n_completed), itemStyle: { color: '#2f5bea', borderRadius: [0, 0, 0, 0] }, barMaxWidth: 16 },
        { name: '爽约', type: 'bar', stack: 'a', data: rows.map((r) => r.n_no_show), itemStyle: { color: '#f97316' } },
        { name: '取消/撤销', type: 'bar', stack: 'a', data: rows.map((r) => r.n_cancelled), itemStyle: { color: '#cbd5e1', borderRadius: [3, 3, 0, 0] } },
      ],
    };
  }, [trend.data]);

  return (
    <>
      <div className="stat-grid">
        <Stat icon={<AuditOutlined />} color="#d97706" bg="#fff4e0" value={v?.pending_reviews ?? '–'} label="待审批预约" onClick={() => nav('/manage/reviews')} />
        <Stat icon={<SolutionOutlined />} color="#7c3aed" bg="#f3e8ff" value={v?.pending_certs ?? '–'} label="待审核资质申请" onClick={() => nav('/manage/certs')} />
        <Stat icon={<AlertOutlined />} color="#dc2626" bg="#fee2e2" value={v?.appealing ?? '–'} label="待处理申诉" onClick={() => nav('/manage/violations')} />
        <Stat icon={<FieldTimeOutlined />} color="#2f5bea" bg="#eef2ff" value={v ? `${v.in_use_now} / ${v.today_reservations}` : '–'} label="正在使用 / 今日预约" />
        <Stat icon={<AppstoreOutlined />} color="#0891b2" bg="#e0f7fa" value={v?.dev_available ?? '–'} label="可预约设备" onClick={() => nav('/manage/devices')} />
        <Stat icon={<ToolOutlined />} color="#b45309" bg="#fef3c7" value={v?.dev_down ?? '–'} label="维护或故障设备" onClick={() => nav('/manage/devices')} />
        <Stat icon={<ExperimentOutlined />} color="#16a34a" bg="#e8f7ee" value={v?.avg_use_rate != null ? `${v.avg_use_rate}%` : '–'} label="近 30 天平均利用率" onClick={() => nav('/manage/stats')} />
        <Stat icon={<StopOutlined />} color="#475569" bg="#f1f5f9" value={v?.active_suspensions ?? '–'} label="暂停预约中的用户" />
      </div>
      <Row gutter={16}>
        <Col xs={24} xl={14}>
          <Card title="近 30 天预约情况" extra={<a onClick={() => nav('/manage/stats')}>统计报表</a>}>
            {trend.loading ? <Skeleton active /> : <Chart option={option} height={300} />}
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card title="待审批的预约" extra={<a onClick={() => nav('/manage/reviews')}>去审批</a>}>
            <List
              loading={pending.loading}
              dataSource={pending.data?.items ?? []}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有待审批的预约" /> }}
              renderItem={(r: any) => (
                <List.Item style={{ cursor: 'pointer' }} onClick={() => nav('/manage/reviews')}>
                  <List.Item.Meta
                    title={<Space>{r.device_name}<span className="muted" style={{ fontWeight: 400 }}>{r.user_name}</span></Space>}
                    description={fmtRange(r.start_at, r.end_at)}
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
