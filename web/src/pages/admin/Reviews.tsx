import { App, Button, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, Tooltip } from 'antd';
import { useState } from 'react';
import { get, post } from '../../api';
import { useAuth } from '../../auth';
import PageHeader from '../../components/PageHeader';
import ReservationDrawer from '../../components/ReservationDrawer';
import StatusTag from '../../components/StatusTag';
import { RES_STATUS, ROLE_LABEL } from '../../constants';
import { useAsync } from '../../hooks';
import { fmtDateTime, fmtRange, now, tz, type Dayjs } from '../../time';

type Dialog = { kind: 'reject' | 'revoke' | 'violation'; r: any } | null;

export default function Reviews() {
  const { meta } = useAuth();
  const { message, modal } = App.useApp();
  const [tab, setTab] = useState('pending');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>();
  const [deviceId, setDeviceId] = useState<number>();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [form] = Form.useForm();

  const devices = useAsync(() => get<any[]>('/api/devices', { managed: '1' }), []);
  const list = useAsync(
    () =>
      get('/api/manage/reservations', {
        status: tab === 'pending' ? 'pending' : status,
        deviceId,
        from: tab === 'all' ? range?.[0].format('YYYY-MM-DD') : undefined,
        to: tab === 'all' ? range?.[1].format('YYYY-MM-DD') : undefined,
        q: tab === 'all' ? q : undefined,
        page,
        pageSize: 10,
      }),
    [tab, status, deviceId, range, q, page],
  );

  const doPost = async (url: string, body: unknown, ok: string) => {
    try {
      await post(url, body);
      message.success(ok);
      setDialog(null);
      void list.reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const approve = (r: any) =>
    modal.confirm({
      title: '通过这条预约？',
      content: `${r.user_name} · ${r.device_name} · ${fmtRange(r.start_at, r.end_at)}`,
      okText: '通过',
      onOk: () => doPost(`/api/manage/reservations/${r.res_id}/review`, { approve: true }, '已通过'),
    });

  const submitDialog = async () => {
    const v = await form.validateFields();
    const r = dialog!.r;
    if (dialog!.kind === 'reject') await doPost(`/api/manage/reservations/${r.res_id}/review`, { approve: false, comment: v.comment }, '已驳回');
    if (dialog!.kind === 'revoke') await doPost(`/api/reservations/${r.res_id}/cancel`, { reason: v.comment }, '已撤销，预约人会收到通知');
    if (dialog!.kind === 'violation') {
      try {
        await post('/api/manage/violations', { userId: r.user_id, resId: r.res_id, type: v.type, points: v.points, description: v.description });
        message.success('已记录违规');
        setDialog(null);
      } catch (e) {
        message.error((e as Error).message);
      }
    }
  };

  const openDialog = (kind: 'reject' | 'revoke' | 'violation', r: any) => {
    form.resetFields();
    if (kind === 'violation') form.setFieldsValue({ type: 'RULE', points: 3 });
    setDialog({ kind, r });
  };

  const columns = [
    {
      title: '预约人',
      render: (_: unknown, r: any) => (
        <div>
          <Space size={6}>
            <b>{r.user_name}</b>
            {r.user_points > 0 && (
              <Tooltip title="近期违规分">
                <Tag color={r.user_points * 2 >= (meta?.params.suspend_threshold ?? 6) ? 'red' : 'orange'} bordered={false}>{r.user_points} 分</Tag>
              </Tooltip>
            )}
          </Space>
          <div className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{r.user_account} · {ROLE_LABEL[r.user_role]}</div>
        </div>
      ),
    },
    { title: '设备', dataIndex: 'device_name' },
    { title: '时段', render: (_: unknown, r: any) => <span style={{ whiteSpace: 'nowrap' }}>{fmtRange(r.start_at, r.end_at)}</span> },
    { title: '用途', dataIndex: 'purpose', ellipsis: true, width: 200 },
    { title: '状态', render: (_: unknown, r: any) => <StatusTag map={RES_STATUS} value={r.status} /> },
    { title: '提交时间', dataIndex: 'created_at', render: fmtDateTime, responsive: ['xxl' as const] },
    {
      title: '操作',
      width: 210,
      render: (_: unknown, r: any) => {
        const future = tz(r.start_at).isAfter(now());
        return (
          <Space size={4} onClick={(e) => e.stopPropagation()}>
            {r.status === 'pending' && future && (
              <>
                <Button size="small" type="primary" onClick={() => approve(r)}>通过</Button>
                <Button size="small" danger onClick={() => openDialog('reject', r)}>驳回</Button>
              </>
            )}
            {['approved', 'offered'].includes(r.status) && future && (
              <Button size="small" type="text" danger onClick={() => openDialog('revoke', r)}>撤销</Button>
            )}
            {['completed', 'in_use', 'no_show'].includes(r.status) && (
              <Button size="small" type="text" onClick={() => openDialog('violation', r)}>记违规</Button>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader title="预约审批" desc="只显示你负责的实验室的设备预约。驳回、撤销需要填写原因，预约人会收到通知。" />
      <div className="table-card" style={{ padding: '4px 16px 16px' }}>
        <Tabs
          activeKey={tab}
          onChange={(k) => { setTab(k); setPage(1); }}
          items={[{ key: 'pending', label: '待审批' }, { key: 'all', label: '全部预约' }]}
        />
        <div className="filter-bar">
          <Select allowClear placeholder="全部设备" style={{ width: 220 }} value={deviceId} onChange={(v) => { setDeviceId(v); setPage(1); }}
            options={(devices.data ?? []).map((d) => ({ value: d.device_id, label: d.name }))} />
          {tab === 'all' && (
            <>
              <Select allowClear placeholder="全部状态" style={{ width: 130 }} value={status} onChange={(v) => { setStatus(v); setPage(1); }}
                options={Object.entries(RES_STATUS).map(([k, v]) => ({ value: k, label: v.label }))} />
              <DatePicker.RangePicker value={range as any} onChange={(v) => { setRange(v as any); setPage(1); }} />
              <Input.Search allowClear placeholder="预约人姓名、学号或设备名" style={{ width: 240 }} onSearch={(v) => { setQ(v.trim()); setPage(1); }} />
            </>
          )}
        </div>
        <Table<any>
          scroll={{ x: 'max-content' }}
          rowKey="res_id"
          loading={list.loading}
          dataSource={list.data?.items}
          columns={columns}
          onRow={(r) => ({ onClick: () => setOpen(r.res_id), style: { cursor: 'pointer' } })}
          pagination={{ current: page, pageSize: 10, total: list.data?.total, onChange: setPage, showTotal: (t) => `共 ${t} 条` }}
        />
      </div>
      <ReservationDrawer resId={open} onClose={() => setOpen(null)} />
      <Modal
        open={!!dialog}
        title={dialog?.kind === 'reject' ? '驳回预约' : dialog?.kind === 'revoke' ? '撤销预约' : '记录违规'}
        okText="确定"
        okButtonProps={{ danger: dialog?.kind !== 'violation' }}
        onOk={submitDialog}
        onCancel={() => setDialog(null)}
        destroyOnClose
      >
        {dialog && (
          <div className="card-soft" style={{ padding: 12, marginBottom: 16 }}>
            <b>{dialog.r.user_name}</b> · {dialog.r.device_name}
            <div className="muted" style={{ fontSize: 13 }}>{fmtRange(dialog.r.start_at, dialog.r.end_at)}</div>
          </div>
        )}
        <Form form={form} layout="vertical" preserve={false}>
          {dialog?.kind === 'violation' ? (
            <>
              <Form.Item name="type" label="违规类型" rules={[{ required: true }]}>
                <Select
                  options={meta?.violationTypes.filter((t) => !['NO_SHOW', 'LATE_CANCEL', 'OVERTIME'].includes(t.code))
                    .map((t) => ({ value: t.code, label: `${t.name}（默认 ${t.default_points} 分）` }))}
                  onChange={(v) => form.setFieldValue('points', meta?.violationTypes.find((t) => t.code === v)?.default_points)}
                />
              </Form.Item>
              <Form.Item name="points" label="扣分" rules={[{ required: true }]} extra="爽约、临近取消、超时由系统自动记录，这里用于记录人工发现的问题">
                <InputNumber min={1} max={20} addonAfter="分" style={{ width: 160 }} />
              </Form.Item>
              <Form.Item name="description" label="说明" rules={[{ required: true, whitespace: true, message: '请填写说明' }]}>
                <Input.TextArea rows={3} maxLength={200} showCount />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="comment" label={dialog?.kind === 'reject' ? '驳回理由' : '撤销原因'} rules={[{ required: true, whitespace: true, message: '请填写原因' }]}>
              <Input.TextArea rows={3} maxLength={200} showCount />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </>
  );
}
