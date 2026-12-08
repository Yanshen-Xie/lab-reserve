import {
  AlertOutlined, AppstoreOutlined, AuditOutlined, CalendarOutlined, ClockCircleOutlined, ExperimentOutlined, FieldTimeOutlined,
  SafetyCertificateOutlined, SolutionOutlined, StopOutlined, ToolOutlined, WarningOutlined, ArrowRightOutlined, SearchOutlined,
} from '@ant-design/icons';
import { Button, Card, Col, Empty, Input, List, Row, Skeleton, Space, Tag, Typography } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api';
import { useAuth } from '../auth';
import Chart from '../components/Chart';
import PageHeader from '../components/PageHeader';
import ReservationDrawer from '../components/ReservationDrawer';
import ResActionButtons from '../components/ResActionButtons';
import StatusTag from '../components/StatusTag';
import DeviceIcon from '../components/DeviceIcon';
import InstrumentArt from '../components/InstrumentArt';
import { useResActions } from '../components/useResActions';
import { CREDIT_STATE, RES_STATUS } from '../constants';
import { useAsync } from '../hooks';
import { fmtRange, fromNow, now, tz } from '../time';

function Stat({ icon, color, bg, value, label, onClick }: { icon: ReactNode; color: string; bg: string; value: ReactNode; label: string; onClick?: () => void }) {
  const Container = onClick ? 'button' : 'div';
  return (
    <Container className={`stat-card ${onClick ? 'clickable' : ''}`} onClick={onClick}>
      <div className="stat-icon" style={{ color, background: bg }}>{icon}</div>
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
      </div>
      {onClick && <ArrowRightOutlined className="stat-arrow" />}
    </Container>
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
      <PageHeader title={`${greeting()}，${me?.name}`} desc={isAdmin ? '查看实验室运行情况，及时处理预约与资质申请。' : '查看实验安排，找到适合你的仪器。'} extra={<span className="date-label"><CalendarOutlined /> {now().format('YYYY年M月D日 dddd')}</span>} />
      {isAdmin ? <AdminDashboard /> : <UserDashboard />}
    </>
  );
}

function UserDashboard() {
  const { me, meta } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState<number | null>(null);
  const [query, setQuery] = useState('');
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
      <section className="booking-entry">
        <div className="booking-entry-main">
          <span className="eyebrow">仪器共享 · 科研服务</span>
          <h2>预约仪器，安排实验</h2>
          <p>按研究需要查找设备，查看开放时段与准入要求。</p>
          <Input.Search className="dashboard-search" prefix={<SearchOutlined />} placeholder="搜索仪器名称、型号或资产编号" enterButton="查找仪器" value={query} maxLength={50} onChange={(e) => setQuery(e.target.value)} onSearch={() => nav(`/devices${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`)} />
          <div className="entry-links"><button onClick={() => nav('/devices')}><AppstoreOutlined /> 全部设备 <ArrowRightOutlined aria-hidden /></button><button onClick={() => nav('/my/certs')}><SafetyCertificateOutlined /> 我的操作资质 <ArrowRightOutlined aria-hidden /></button></div>
        </div>
        <div className="booking-entry-art"><span className="art-label">PRECISION INSTRUMENTS</span><InstrumentArt /><div className="art-caption"><span>精密表征</span><span>开放 · 共享</span></div></div>
      </section>
      <div className="stat-grid">
        <Stat icon={<CalendarOutlined />} color="#176451" bg="#eaf1e7" value={items.filter((r) => r.status !== 'offered').length} label="待开始的预约" onClick={() => nav('/my/reservations')} />
        <Stat icon={<ClockCircleOutlined />} color="#8a713e" bg="#f3efdf" value={offers.length} label="待确认的候补名额" onClick={() => nav('/my/waitlist')} />
        <Stat icon={<SafetyCertificateOutlined />} color="#23745b" bg="#edf3e7" value={effective.length} label={expiring.length ? `有效操作证 · ${expiring.length} 张将到期` : '有效操作证'} onClick={() => nav('/my/certs')} />
        <Stat icon={<WarningOutlined />} color={credit.credit_state === 'good' ? '#427480' : '#ba4842'} bg={credit.credit_state === 'good' ? '#eaf1f3' : '#f8e9e4'}
          value={<span>{credit.recent_points}<span className="muted" style={{ fontSize: 14 }}> / {threshold} 分</span></span>}
          label={CREDIT_STATE[credit.credit_state].label} onClick={() => nav('/my/credit')} />
      </div>

      <Row gutter={[24, 24]}>
        <Col xs={24} xl={15}>
          {offers.length > 0 && (
            <Card title="候补名额待确认" style={{ marginBottom: 16, borderColor: '#ddd9c6' }} styles={{ header: { background: '#faf8ef' } }}>
              <List
                dataSource={offers}
                renderItem={(r: any) => (
                  <List.Item actions={[<ResActionButtons key="a" r={r} actions={actions} size="middle" />]}>
                    <List.Item.Meta
                      title={r.device_name}
                      description={<span>{fmtRange(r.start_at, r.end_at)} · <span style={{ color: '#8a713e' }}>{fromNow(r.offer_expires_at)}截止确认</span></span>}
                    />
                  </List.Item>
                )}
              />
            </Card>
          )}
          <Card className="upcoming-card" title={<span><span className="section-mark" />近期预约</span>} extra={<Button type="link" onClick={() => nav('/my/reservations')}>全部预约 <ArrowRightOutlined aria-hidden /></Button>}>
            {up.loading ? <Skeleton active /> : items.filter((r) => r.status !== 'offered').length === 0 ? (
              <div className="reservation-empty"><div className="empty-calendar"><CalendarOutlined /><span>预约你的下一次实验</span></div><p>暂无待开始的预约。选择仪器后，即可在周排期中预约时段。</p><Button type="primary" onClick={() => nav('/devices')}>浏览可预约设备 <ArrowRightOutlined aria-hidden /></Button><div className="booking-steps"><span><b>01</b> 查找仪器</span><i /><span><b>02</b> 选择时段</span><i /><span><b>03</b> 确认预约</span></div></div>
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
            {items.some((r) => r.status !== 'offered') && <div className="reservation-reminder"><ClockCircleOutlined /><div><b>使用提醒</b><p>按时签到、签退。临时调整实验计划时，请及时取消预约，释放仪器时段。</p></div></div>}
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <Card className="eligible-card" title={<span><span className="section-mark" />符合我的资质</span>} extra={<Button type="link" onClick={() => nav('/devices?qualified=1')}>查看全部 <ArrowRightOutlined aria-hidden /></Button>}>
            {devices.loading ? <Skeleton active /> : (
              <List
                size="small"
                dataSource={(devices.data ?? []).filter((d: any) => d.status === 'available').slice(0, 4)}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有可预约的设备，先去申请操作资质吧" /> }}
                renderItem={(d: any) => (
                  <List.Item>
                    <button className="eligible-device" onClick={() => nav(`/devices/${d.device_id}`)}><DeviceIcon category={d.category_name} size={42} /><span><b>{d.name}</b><Typography.Text type="secondary">{d.model} · {d.lab_name}</Typography.Text></span><ArrowRightOutlined aria-hidden /></button>
                  </List.Item>
                )}
              />
            )}
            <div className="panel-note"><SafetyCertificateOutlined /> 根据当前有效操作证匹配</div>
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
        { name: '完成', type: 'bar', stack: 'a', data: rows.map((r) => r.n_completed), itemStyle: { color: '#176451', borderRadius: [0, 0, 0, 0] }, barMaxWidth: 16 },
        { name: '爽约', type: 'bar', stack: 'a', data: rows.map((r) => r.n_no_show), itemStyle: { color: '#b68544' } },
        { name: '取消/撤销', type: 'bar', stack: 'a', data: rows.map((r) => r.n_cancelled), itemStyle: { color: '#cbd5e1', borderRadius: [3, 3, 0, 0] } },
      ],
    };
  }, [trend.data]);

  return (
    <>
      <section className="admin-entry"><div><span className="eyebrow">实验室运行</span><h2>预约有序，设备可用</h2><p>优先处理待办申请，保障仪器开放与实验安排。</p></div><div className="admin-entry-actions"><Button onClick={() => nav('/manage/devices')} icon={<ToolOutlined />}>设备管理</Button><Button type="primary" onClick={() => nav('/manage/reviews')}>处理预约审批 <ArrowRightOutlined aria-hidden /></Button></div></section>
      <div className="stat-grid">
        <Stat icon={<AuditOutlined />} color="#a36b1f" bg="#faf1df" value={v?.pending_reviews ?? '–'} label="待审批预约" onClick={() => nav('/manage/reviews')} />
        <Stat icon={<SolutionOutlined />} color="#8a713e" bg="#f3efdf" value={v?.pending_certs ?? '–'} label="待审核资质申请" onClick={() => nav('/manage/certs')} />
        <Stat icon={<AlertOutlined />} color="#ba4842" bg="#f8e9e4" value={v?.appealing ?? '–'} label="待处理申诉" onClick={() => nav('/manage/violations')} />
        <Stat icon={<FieldTimeOutlined />} color="#176451" bg="#eaf1e7" value={v ? `${v.in_use_now} / ${v.today_reservations}` : '–'} label="正在使用 / 今日预约" />
        <Stat icon={<AppstoreOutlined />} color="#427480" bg="#eaf1f3" value={v?.dev_available ?? '–'} label="可预约设备" onClick={() => nav('/manage/devices')} />
        <Stat icon={<ToolOutlined />} color="#946b32" bg="#f8efdc" value={v?.dev_down ?? '–'} label="维护或故障设备" onClick={() => nav('/manage/devices')} />
        <Stat icon={<ExperimentOutlined />} color="#23745b" bg="#edf3e7" value={v?.avg_use_rate != null ? `${v.avg_use_rate}%` : '–'} label="近 30 天平均利用率" onClick={() => nav('/manage/stats')} />
        <Stat icon={<StopOutlined />} color="#475569" bg="#f1f5f9" value={v?.active_suspensions ?? '–'} label="暂停预约中的用户" />
      </div>
      <Row gutter={[24, 24]}>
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
