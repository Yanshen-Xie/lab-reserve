import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, DatePicker, Form, Input, Modal, Progress, Segmented, Select, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { del, get, post } from '../../api';
import DeviceForm from '../../components/DeviceForm';
import PageHeader from '../../components/PageHeader';
import StatusTag from '../../components/StatusTag';
import { DEVICE_STATUS } from '../../constants';
import { useAsync } from '../../hooks';
import { dayjs, fmtRange, now, TZ, type Dayjs } from '../../time';

// 与数据库 device_status_transition 表一致
const NEXT: Record<string, string[]> = {
  available: ['maintenance', 'fault', 'retired'],
  maintenance: ['available', 'fault', 'retired'],
  fault: ['maintenance', 'available', 'retired'],
  retired: [],
};

export default function DeviceManage() {
  const nav = useNavigate();
  const { message } = App.useApp();
  const [view, setView] = useState<'active' | 'retired'>('active');
  const list = useAsync(() => get<any[]>('/api/devices', { managed: '1', status: view === 'retired' ? 'retired' : undefined }), [view]);
  const [edit, setEdit] = useState<{ id?: number } | null>(null);
  const [statusDlg, setStatusDlg] = useState<any>(null);
  const [downDlg, setDownDlg] = useState<any>(null);
  const [downtimes, setDowntimes] = useState<any[]>([]);
  const [form] = Form.useForm();
  const [dform] = Form.useForm();

  const openDown = async (d: any) => {
    dform.resetFields();
    setDownDlg(d);
    setDowntimes((await get(`/api/devices/${d.device_id}`)).downtimes);
  };

  const submitStatus = async () => {
    const v = await form.validateFields();
    try {
      const r = await post<{ revoked: number }>(`/api/devices/${statusDlg.device_id}/status`, v);
      message.success(r.revoked ? `状态已更新，撤销了 ${r.revoked} 个未开始的预约并通知了预约人` : '状态已更新');
      setStatusDlg(null);
      void list.reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const submitDown = async () => {
    const v = await dform.validateFields();
    // 选择器里的时间按北京时间解释，与浏览器所在时区无关
    const [s, e] = (v.range as [Dayjs, Dayjs]).map((x) => dayjs.tz(x.format('YYYY-MM-DD HH:mm'), TZ));
    try {
      const r = await post<{ revoked: number }>(`/api/devices/${downDlg.device_id}/downtimes`, { start: s.format(), end: e.format(), reason: v.reason });
      message.success(r.revoked ? `已安排停机，撤销了 ${r.revoked} 个重叠的预约` : '已安排停机');
      dform.resetFields();
      setDowntimes((await get(`/api/devices/${downDlg.device_id}`)).downtimes);
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const removeDown = async (id: number) => {
    try {
      await del(`/api/downtimes/${id}`);
      setDowntimes((await get(`/api/devices/${downDlg.device_id}`)).downtimes);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="设备管理"
        desc="只列出你负责的实验室的设备。状态改为维护、故障或停用时，系统会撤销所有尚未开始的预约并通知预约人。"
        extra={
          <>
            <Segmented value={view} onChange={(v) => setView(v as 'active' | 'retired')} options={[{ value: 'active', label: '在用设备' }, { value: 'retired', label: '已停用' }]} />
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>新建设备</Button>
          </>
        }
      />
      <div className="table-card">
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="device_id"
          loading={list.loading}
          dataSource={list.data}
          pagination={{ pageSize: 12 }}
          columns={[
            { title: '设备', render: (_, d: any) => <div><a onClick={() => nav(`/devices/${d.device_id}`)}><b>{d.name}</b></a><div className="muted mono" style={{ fontSize: 12 }}>{d.asset_no} · {d.model}</div></div> },
            { title: '实验室', render: (_, d: any) => `${d.lab_name} ${d.room}` },
            { title: '状态', dataIndex: 'status', render: (v) => <StatusTag map={DEVICE_STATUS} value={v} /> },
            { title: '审批', dataIndex: 'needs_approval', render: (v) => (v ? <Tag color="orange" bordered={false}>需审批</Tag> : <span className="muted">自动确认</span>) },
            { title: '时长规则', render: (_, d: any) => <span className="muted">{d.min_slot_min}–{d.max_slot_min} 分 / 粒度 {d.slot_step_min}</span> },
            { title: '近 30 天利用率', dataIndex: 'use_rate', render: (v) => <Progress percent={Number(v ?? 0)} size="small" style={{ width: 120, margin: 0 }} /> },
            {
              title: '操作',
              render: (_, d: any) => (
                <Space size={4}>
                  <Button size="small" type="link" onClick={() => setEdit({ id: d.device_id })}>编辑</Button>
                  <Button size="small" type="link" disabled={!NEXT[d.status].length} onClick={() => { form.resetFields(); setStatusDlg(d); }}>改状态</Button>
                  <Button size="small" type="link" disabled={d.status === 'retired'} onClick={() => openDown(d)}>停机计划</Button>
                </Space>
              ),
            },
          ]}
        />
      </div>

      <DeviceForm open={!!edit} deviceId={edit?.id} onClose={() => setEdit(null)} onSaved={() => { message.success('已保存'); setEdit(null); void list.reload(); }} />

      <Modal open={!!statusDlg} title={`变更状态 · ${statusDlg?.name ?? ''}`} onOk={submitStatus} onCancel={() => setStatusDlg(null)} okText="确定" destroyOnClose>
        {statusDlg && (
          <Form form={form} layout="vertical" preserve={false}>
            <Form.Item label="当前状态"><StatusTag map={DEVICE_STATUS} value={statusDlg.status} /></Form.Item>
            <Form.Item name="status" label="变更为" rules={[{ required: true, message: '请选择' }]}>
              <Select options={NEXT[statusDlg.status].map((s) => ({ value: s, label: DEVICE_STATUS[s].label }))} />
            </Form.Item>
            <Form.Item noStyle shouldUpdate>
              {() => ['maintenance', 'fault', 'retired'].includes(form.getFieldValue('status')) && (
                <Alert type="warning" showIcon style={{ marginBottom: 16 }}
                  message={form.getFieldValue('status') === 'retired' ? '停用是终态，之后不能恢复；所有未开始的预约和候补都会被撤销。' : '所有尚未开始的预约会被撤销（不计违规）并通知预约人，排队中的候补会被取消。'} />
              )}
            </Form.Item>
            <Form.Item name="reason" label="原因" rules={[{ required: true, whitespace: true, message: '请填写原因' }]}>
              <Input.TextArea rows={3} maxLength={200} showCount placeholder="例如：电子枪发射电流不稳，已联系厂家" />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <Modal open={!!downDlg} title={`停机计划 · ${downDlg?.name ?? ''}`} footer={null} onCancel={() => setDownDlg(null)} width={600} destroyOnClose>
        <div className="section-title">已安排</div>
        {downtimes.length === 0 ? <div className="muted" style={{ marginBottom: 16 }}>暂无</div> : downtimes.map((x) => (
          <div key={x.downtime_id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef0f3' }}>
            <span><Tag color="red" bordered={false}>{fmtRange(x.start_at, x.end_at)}</Tag>{x.reason}</span>
            <Button size="small" type="link" danger onClick={() => removeDown(x.downtime_id)}>删除</Button>
          </div>
        ))}
        <div className="section-title" style={{ marginTop: 20 }}>新增停机</div>
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="与停机时段重叠的预约会被撤销（不计违规），重叠的候补会被取消。" />
        <Form form={dform} layout="vertical">
          <Form.Item name="range" label="停机时段" rules={[{ required: true, message: '请选择时段' }]}>
            <DatePicker.RangePicker showTime={{ format: 'HH:mm', minuteStep: 30 }} format="YYYY-MM-DD HH:mm" style={{ width: '100%' }}
              disabledDate={(d) => d.isBefore(now().startOf('day'))} />
          </Form.Item>
          <Form.Item name="reason" label="原因" rules={[{ required: true, whitespace: true, message: '请填写原因' }]}>
            <Input maxLength={200} placeholder="例如：年度保养与校准" />
          </Form.Item>
          <Button type="primary" onClick={submitDown}>安排停机</Button>
        </Form>
      </Modal>
    </>
  );
}
