import { App, Button, Form, Input, Modal, Radio, Space, Table, Tabs, Tag } from 'antd';
import { useState } from 'react';
import { get, post } from '../../api';
import PageHeader from '../../components/PageHeader';
import StatusTag from '../../components/StatusTag';
import { VIO_STATUS } from '../../constants';
import { useAsync } from '../../hooks';
import { fmtDateTime } from '../../time';

export default function Violations() {
  const { message } = App.useApp();
  const [tab, setTab] = useState('appealing');
  const [page, setPage] = useState(1);
  const [handle, setHandle] = useState<any>(null);
  const [form] = Form.useForm();
  const list = useAsync(() => get('/api/manage/violations', { status: tab === 'all' ? undefined : tab, page, pageSize: 10 }), [tab, page]);

  const submit = async () => {
    const v = await form.validateFields();
    try {
      await post(`/api/manage/violations/${handle.vio_id}/handle`, v);
      message.success(v.accept ? '申诉成立，违规已撤销' : '已驳回申诉');
      setHandle(null);
      void list.reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="违规与申诉" desc="爽约、临近取消、超时由系统自动记录；申诉成立后撤销该条违规，分数回落到暂停线以下时自动恢复预约资格。" />
      <div className="table-card" style={{ padding: '4px 16px 16px' }}>
        <Tabs activeKey={tab} onChange={(k) => { setTab(k); setPage(1); }}
          items={[{ key: 'appealing', label: '待处理申诉' }, { key: 'valid', label: '有效记录' }, { key: 'revoked', label: '已撤销' }, { key: 'all', label: '全部' }]} />
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="vio_id"
          loading={list.loading}
          dataSource={list.data?.items}
          pagination={{ current: page, pageSize: 10, total: list.data?.total, onChange: setPage, showTotal: (t) => `共 ${t} 条` }}
          expandable={{
            rowExpandable: (v: any) => !!v.appeal_reason,
            expandedRowRender: (v: any) => (
              <div style={{ padding: '4px 8px' }}>
                <div><b>申诉理由：</b>{v.appeal_reason}（{fmtDateTime(v.appealed_at)}）</div>
                {v.handle_comment && <div style={{ marginTop: 4 }}><b>处理意见：</b>{v.handle_comment}（{v.handled_by_name}，{fmtDateTime(v.handled_at)}）</div>}
              </div>
            ),
          }}
          columns={[
            { title: '用户', render: (_, v: any) => <div><b>{v.user_name}</b><div className="muted" style={{ fontSize: 12 }}>{v.user_account}</div></div> },
            { title: '类型', render: (_, v: any) => <span>{v.type_name} <Tag color="red" bordered={false}>{v.points} 分</Tag></span> },
            { title: '说明', dataIndex: 'description', ellipsis: true },
            { title: '设备', dataIndex: 'device_name', render: (v) => v ?? '—' },
            { title: '记录', render: (_, v: any) => <div><div>{fmtDateTime(v.created_at)}</div><div className="muted" style={{ fontSize: 12 }}>{v.recorded_by_name ?? '系统自动'}</div></div> },
            { title: '状态', dataIndex: 'status', render: (v) => <StatusTag map={VIO_STATUS} value={v} /> },
            {
              title: '操作',
              render: (_, v: any) => v.status === 'appealing' && (
                <Button size="small" type="primary" onClick={() => { form.resetFields(); form.setFieldValue('accept', true); setHandle(v); }}>处理申诉</Button>
              ),
            },
          ]}
        />
      </div>
      <Modal open={!!handle} title="处理申诉" onOk={submit} onCancel={() => setHandle(null)} okText="提交" destroyOnClose>
        {handle && (
          <div className="card-soft" style={{ padding: 12, marginBottom: 16 }}>
            <Space><b>{handle.user_name}</b>{handle.type_name}<Tag color="red" bordered={false}>{handle.points} 分</Tag></Space>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{handle.description}</div>
            <div style={{ marginTop: 8 }}><b>申诉理由：</b>{handle.appeal_reason}</div>
          </div>
        )}
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="accept" label="处理结果" rules={[{ required: true }]}>
            <Radio.Group options={[{ value: true, label: '申诉成立，撤销违规' }, { value: false, label: '驳回申诉，维持原记录' }]} />
          </Form.Item>
          <Form.Item name="comment" label="处理意见" rules={[{ required: true, whitespace: true, message: '请填写处理意见' }]}>
            <Input.TextArea rows={3} maxLength={200} showCount />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
