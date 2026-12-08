import { App, Button, Empty, Form, Input, List, Modal, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { get, post } from '../api';
import { CREDIT_STATE, ROLE_LABEL } from '../constants';
import { fmtDateTime } from '../time';
import StatusTag from './StatusTag';

/** 持证查询：按姓名或学号找到用户，查看其操作证，必要时吊销（会连带撤销依赖该证的未开始预约） */
export default function UserCertLookup() {
  const { message } = App.useApp();
  const [users, setUsers] = useState<any[]>([]);
  const [picked, setPicked] = useState<any>(null);
  const [certs, setCerts] = useState<any[]>([]);
  const [revoke, setRevoke] = useState<any>(null);
  const [form] = Form.useForm();

  const search = async (q: string) => {
    if (!q.trim()) return;
    try {
      setUsers(await get('/api/manage/users', { q: q.trim() }));
    } catch (e) {
      message.error((e as Error).message);
    }
  };
  const pick = async (u: any) => {
    setPicked(u);
    setCerts(await get(`/api/manage/users/${u.user_id}/certs`));
  };
  const submitRevoke = async () => {
    const { reason } = await form.validateFields();
    try {
      const r = await post<{ revoked: number }>(`/api/manage/users/${picked.user_id}/certs/${revoke.cert_type_id}/revoke`, { reason });
      message.success(r.revoked ? `已吊销，并撤销了 ${r.revoked} 个依赖该证的未开始预约` : '已吊销');
      setRevoke(null);
      await pick(picked);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 16 }}>
      <div>
        <Input.Search placeholder="姓名或学号 / 工号" allowClear enterButton="查询" onSearch={search} />
        <List
          style={{ marginTop: 12 }}
          dataSource={users}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="输入姓名或学号查询" /> }}
          renderItem={(u) => (
            <List.Item onClick={() => pick(u)} style={{ cursor: 'pointer', padding: '8px 10px', borderRadius: 8, background: picked?.user_id === u.user_id ? '#eaf1e7' : undefined }}>
              <div>
                <b>{u.name}</b> <span className="muted mono">{u.account}</span>
                <div className="muted" style={{ fontSize: 12 }}>{ROLE_LABEL[u.role]} · {u.dept_name}</div>
              </div>
              <StatusTag map={CREDIT_STATE} value={u.credit_state} />
            </List.Item>
          )}
        />
      </div>
      <div>
        {picked ? (
          <>
            <div className="section-title">{picked.name} 的操作证</div>
            <Table
              scroll={{ x: 'max-content' }}
              rowKey="cert_type_id"
              dataSource={certs}
              pagination={false}
              locale={{ emptyText: '没有持证记录' }}
              columns={[
                { title: '操作证', dataIndex: 'cert_name' },
                { title: '等级', dataIndex: 'level', render: (v) => `${v} 级` },
                { title: '签发', dataIndex: 'issued_at', render: fmtDateTime },
                { title: '到期', dataIndex: 'expires_at', render: fmtDateTime },
                {
                  title: '状态',
                  render: (_, c: any) => c.status === 'revoked' ? <Tag color="red" bordered={false}>已吊销</Tag>
                    : c.effective ? <Tag color="green" bordered={false}>有效</Tag> : <Tag bordered={false}>已过期</Tag>,
                },
                {
                  title: '',
                  render: (_, c: any) => c.status === 'valid' && (
                    <Button size="small" danger type="text" onClick={() => { form.resetFields(); setRevoke(c); }}>吊销</Button>
                  ),
                },
              ]}
            />
          </>
        ) : (
          <Empty style={{ marginTop: 60 }} description="在左侧选择一位用户" />
        )}
      </div>
      <Modal open={!!revoke} title="吊销操作证" okText="吊销" okButtonProps={{ danger: true }} onOk={submitRevoke} onCancel={() => setRevoke(null)} destroyOnClose>
        {revoke && (
          <Space direction="vertical" style={{ width: '100%', marginBottom: 12 }}>
            <span>{picked?.name} · {revoke.cert_name} {revoke.level} 级</span>
            <span className="muted" style={{ fontSize: 13 }}>吊销后，该用户依赖这张证的未开始预约会被撤销，之后需从 1 级重新申请。</span>
          </Space>
        )}
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="reason" label="吊销原因" rules={[{ required: true, whitespace: true, message: '请填写原因' }]}>
            <Input.TextArea rows={3} maxLength={200} showCount />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
