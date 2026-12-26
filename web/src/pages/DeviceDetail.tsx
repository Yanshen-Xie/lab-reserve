import { ArrowLeftOutlined, CalendarOutlined, CheckCircleFilled, CloseCircleFilled, EnvironmentOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Card, Descriptions, Empty, Result, Skeleton, Space, Table, Tabs, Tag, Timeline } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { get } from '../api';
import BookingModal, { type BookingTarget } from '../components/BookingModal';
import InstrumentArt from '../components/InstrumentArt';
import SlotSuggestions from '../components/SlotSuggestions';
import SchedulePicker from '../components/SchedulePicker';
import ReservationDrawer from '../components/ReservationDrawer';
import StatusTag from '../components/StatusTag';
import WeekSchedule from '../components/WeekSchedule';
import { DEVICE_STATUS, LEVEL_TEXT, WEEKDAY } from '../constants';
import { useAsync } from '../hooks';
import { fmtDateTime, fmtRange, tz } from '../time';

export default function DeviceDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: d, loading, error, reload } = useAsync(() => get(`/api/devices/${id}`), [id]);
  const logs = useAsync(() => (d?.can_manage ? get(`/api/devices/${id}/status-log`) : Promise.resolve([])), [id, d?.can_manage]);
  const [target, setTarget] = useState<BookingTarget | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [openRes, setOpenRes] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  if (error) return <Result status="404" title="设备不存在" extra={<Button onClick={() => nav('/devices')}>返回设备库</Button>} />;
  if (loading && !d) return <Skeleton active paragraph={{ rows: 12 }} />;
  if (!d) return null;

  const hoursText = (wd: number) => {
    const h = d.openHours.find((x: any) => x.weekday === wd);
    return h ? `${h.open_time} – ${h.close_time}` : '不开放';
  };

  return (
    <>
      <Button type="link" icon={<ArrowLeftOutlined />} style={{ paddingLeft: 0, marginBottom: 16 }} onClick={() => nav('/devices')}>
        返回设备库
      </Button>
      <section className="device-detail-hero">
          <div className="detail-illustration" data-family={d.category_name}><span>{d.category_name}</span><InstrumentArt category={d.category_name} /><span className="mono">{d.asset_no}</span></div>
              <div className="detail-heading">
                <div className="eyebrow">仪器档案</div>
                <Space size={10} wrap>
                  <h1>{d.name}</h1>
                  <StatusTag map={DEVICE_STATUS} value={d.status} />
                  {d.needs_approval && <Tag color="orange" bordered={false}>预约需审批</Tag>}
                  {d.in_use_now && <Tag color="blue" bordered={false}>正在使用</Tag>}
                </Space>
                <div className="muted" style={{ marginTop: 4 }}>
                  {d.model} <span className="detail-model-separator">/</span> {d.manufacturer}
                </div>
                <Space size={18} className="muted" style={{ marginTop: 8, fontSize: 15 }} wrap>
                  <span><EnvironmentOutlined /> {d.lab_name} · {d.building} {d.room}</span>
                  <span><UserOutlined /> 负责人 {d.manager_name}</span>
                  <span>{d.category_name}</span>
                </Space>
                {d.description && <div style={{ marginTop: 10, maxWidth: 720 }}>{d.description}</div>}
                <div className="detail-primary-action">{d.qualified ? <span className="qualified-mark"><CheckCircleFilled /> 已满足操作资质</span> : <Button type="link" onClick={() => nav('/my/certs')}>查看并申请所需资质</Button>}<Button type="primary" icon={<CalendarOutlined aria-hidden />} disabled={d.status !== 'available' || !d.qualified} onClick={() => setPickerOpen(true)}>选择预约时段</Button></div>
              </div>
        <div className="detail-rule-strip"><div><span>单次预约</span><b>{d.min_slot_min}–{d.max_slot_min}<small>分钟</small></b></div><div><span>时段间隔</span><b>{d.slot_step_min}<small>分钟</small></b></div><div><span>可提前预约</span><b>{d.max_advance_days}<small>天</small></b></div><div><span>近 30 天利用率</span><b>{d.use_rate ?? 0}<small>%</small></b></div></div>
      </section>

      {d.qualified && d.status === 'available' && (
        <SlotSuggestions key={d.device_id} device={d} reloadKey={reloadKey}
          onSelect={(start, end) => setTarget({ mode: 'reserve', start, end })} />
      )}

      <Card className="schedule-card">
        <Tabs
          items={[
            {
              key: 'schedule',
              label: '预约排期',
              children: (
                <WeekSchedule
                  device={d}
                  reloadKey={reloadKey}
                  onSelect={(start, end) => setTarget({ mode: 'reserve', start, end })}
                  onWaitlist={(it) => setTarget({ mode: 'waitlist', start: tz(it.start_at), end: tz(it.end_at) })}
                  onOpenMine={setOpenRes}
                />
              ),
            },
            {
              key: 'req',
              label: '资质要求',
              children: (
                <>
                  <Table
                    scroll={{ x: 'max-content' }}
                    rowKey="cert_type_id"
                    pagination={false}
                    dataSource={d.requirements}
                    columns={[
                      { title: '操作证', dataIndex: 'name' },
                      { title: '要求等级', dataIndex: 'min_level', render: (v) => `${v} 级（${LEVEL_TEXT[v] ?? ''}）` },
                      { title: '我的等级', dataIndex: 'my_level', render: (v) => (v ? `${v} 级` : '未持有') },
                      {
                        title: '是否满足',
                        render: (_, r: any) =>
                          r.my_level >= r.min_level ? (
                            <span style={{ color: '#23745b' }}><CheckCircleFilled /> 满足</span>
                          ) : (
                            <span style={{ color: '#ba4842' }}><CloseCircleFilled /> 不满足</span>
                          ),
                      },
                    ]}
                  />
                  {!d.qualified && (
                    <Button type="primary" style={{ marginTop: 16 }} onClick={() => nav('/my/certs')}>去申请操作资质</Button>
                  )}
                </>
              ),
            },
            {
              key: 'params',
              label: '技术参数',
              children: d.params.length ? (
                <Descriptions bordered column={{ xs: 1, md: 2 }} size="middle">
                  {d.params.map((p: any) => (
                    <Descriptions.Item key={p.param_name} label={p.param_name}>
                      {p.param_value} {p.unit ?? ''}
                    </Descriptions.Item>
                  ))}
                </Descriptions>
              ) : (
                <Empty description="暂无参数" />
              ),
            },
            {
              key: 'hours',
              label: '开放时间',
              children: (
                <>
                  <Descriptions bordered column={{ xs: 1, md: 4 }} size="middle">
                    {[1, 2, 3, 4, 5, 6, 7].map((w) => (
                      <Descriptions.Item key={w} label={WEEKDAY[w]}>{hoursText(w)}</Descriptions.Item>
                    ))}
                  </Descriptions>
                  {d.downtimes.length > 0 && (
                    <>
                      <div className="section-title" style={{ marginTop: 20 }}>近期停机维护</div>
                      {d.downtimes.map((x: any) => (
                        <div key={x.downtime_id} style={{ padding: '6px 0' }}>
                          <Tag color="red" bordered={false}>{fmtRange(x.start_at, x.end_at)}</Tag> {x.reason}
                        </div>
                      ))}
                    </>
                  )}
                </>
              ),
            },
            ...(d.can_manage
              ? [
                  {
                    key: 'log',
                    label: '状态日志',
                    children: (
                      <Timeline
                        items={(logs.data ?? []).map((l: any) => ({
                          color: l.to_status === 'available' ? 'green' : l.to_status === 'fault' ? 'red' : 'orange',
                          children: (
                            <div>
                              <Space>
                                {l.from_status ? <StatusTag map={DEVICE_STATUS} value={l.from_status} /> : <Tag bordered={false}>入库</Tag>}
                                <span className="muted">→</span>
                                <StatusTag map={DEVICE_STATUS} value={l.to_status} />
                                <span>{l.reason}</span>
                              </Space>
                              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{fmtDateTime(l.changed_at)} · {l.changed_by_name ?? '系统'}</div>
                            </div>
                          ),
                        }))}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Card>

      <SchedulePicker open={pickerOpen} device={d} onClose={() => setPickerOpen(false)} onSelect={(start, end) => setTarget({ mode: 'reserve', start, end })} />

      <BookingModal
        device={d}
        target={target}
        onClose={() => setTarget(null)}
        onDone={() => {
          setTarget(null);
          setReloadKey((k) => k + 1);
          void reload();
        }}
      />
      <ReservationDrawer resId={openRes} onClose={() => setOpenRes(null)} />
    </>
  );
}
