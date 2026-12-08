import { App, Button, Form, Input, Modal, Space, Table, Tabs, Tag } from 'antd';
import { useState } from 'react';
import { get, post } from '../../api';
import { useAuth } from '../../auth';
import PageHeader from '../../components/PageHeader';
import UserCertLookup from '../../components/UserCertLookup';
import StatusTag from '../../components/StatusTag';
import { APP_STATUS } from '../../constants';
import { useAsync } from '../../hooks';
import { fmtDateTime } from '../../time';

export default function CertReviews() {
  const { me, meta } = useAuth();
  const { message } = App.useApp();
  const [tab, setTab] = useState('pending');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ approve: boolean; a: any } | null>(null);
  const [form] = Form.useForm();
  const pass = meta?.params.cert_pass_score ?? 60;
  const list = useAsync(() => get('/api/manage/cert-applications', { status: tab === 'pending' ? 'pending' : undefined, page, pageSize: 10 }), [tab, page]);

  const submit = async () => {
    const v = await form.validateFields();
    try {
      await post(`/api/manage/cert-applications/${dialog!.a.app_id}/review`, { approve: dialog!.approve, comment: v.comment });
      message.success(dialog!.approve ? '已通过，证书已签发' : '已驳回');
      setDialog(null);
      void list.reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="资质审核" desc={`考核成绩低于 ${pass} 分的申请不能通过；不能审核自己的申请。通过后证书等级立即生效。`} />
      <div className="table-card" style={{ padding: '4px 16px 16px' }}>
        <Tabs activeKey={tab} onChange={(k) => { setTab(k); setPage(1); }}
          items={[{ key: 'pending', label: '待审核' }, { key: 'all', label: '全部申请' }, { key: 'lookup', label: '持证查询与吊销' }]} />
        {tab === 'lookup' ? <UserCertLookup /> : <Table
          scroll={{ x: 'max-content' }}
          rowKey="app_id"
          loading={list.loading}
          dataSource={list.data?.items}
          pagination={{ current: page, pageSize: 10, total: list.data?.total, onChange: setPage, showTotal: (t) => `共 ${t} 条` }}
          expandable={{ expandedRowRender: (a: any) => <div style={{ padding: '4px 8px' }}><b>培训与操作经历：</b>{a.statement}</div> }}
          columns={[
            { title: '申请人', render: (_, a: any) => <div><b>{a.user_name}</b><div className="muted" style={{ fontSize: 12 }}>{a.user_account} · {a.dept_name}</div></div> },
            { title: '操作证', dataIndex: 'cert_name' },
            { title: '等级变化', render: (_, a: any) => <span>{a.current_level} 级 → <b>{a.target_level} 级</b></span> },
            { title: '培训学时', dataIndex: 'training_hours', render: (v) => `${v} 小时` },
            { title: '考核成绩', dataIndex: 'exam_score', render: (v) => <Tag color={v >= pass ? 'green' : 'red'} bordered={false}>{v}</Tag> },
            { title: '状态', dataIndex: 'status', render: (v) => <StatusTag map={APP_STATUS} value={v} /> },
            { title: '提交时间', dataIndex: 'created_at', render: fmtDateTime },
            {
              title: '操作',
              render: (_, a: any) =>
                a.status === 'pending' ? (
                  a.user_id === me?.user_id ? <span className="muted">本人申请</span> : (
                    <Space>
                      <Button size="small" type="primary" disabled={a.exam_score < pass} onClick={() => { form.resetFields(); form.setFieldValue('comment', '考核合格'); setDialog({ approve: true, a }); }}>通过</Button>
                      <Button size="small" danger onClick={() => { form.resetFields(); setDialog({ approve: false, a }); }}>驳回</Button>
                    </Space>
                  )
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>{a.reviewer_name ? `${a.reviewer_name}：${a.review_comment ?? ''}` : ''}</span>
                ),
            },
          ]}
        />}
      </div>
      <Modal open={!!dialog} title={dialog?.approve ? '通过资质申请' : '驳回资质申请'} onOk={submit} onCancel={() => setDialog(null)} okText="确定" destroyOnClose>
        {dialog && (
          <div className="card-soft" style={{ padding: 12, marginBottom: 16 }}>
            <b>{dialog.a.user_name}</b> 申请 {dialog.a.cert_name} {dialog.a.target_level} 级 · 成绩 {dialog.a.exam_score}
          </div>
        )}
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="comment" label="审核意见" rules={dialog?.approve ? [] : [{ required: true, whitespace: true, message: '驳回请填写理由' }]}>
            <Input.TextArea rows={3} maxLength={200} showCount />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
