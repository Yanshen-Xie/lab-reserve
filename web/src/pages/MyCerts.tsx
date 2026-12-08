import { SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Col, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { get, post } from '../api';
import { useAuth } from '../auth';
import PageHeader from '../components/PageHeader';
import StatusTag from '../components/StatusTag';
import { APP_STATUS, LEVEL_TEXT } from '../constants';
import { useAction, useAsync } from '../hooks';
import { fmtDateTime, now, tz } from '../time';

function LevelDots({ level, max }: { level: number; max: number }) {
  return (
    <span className="level-dots">
      {Array.from({ length: max }).map((_, i) => <i key={i} className={i < level ? 'on' : ''} />)}
    </span>
  );
}

export default function MyCerts() {
  const { meta } = useAuth();
  const { modal } = App.useApp();
  const act = useAction();
  const { data, loading, reload } = useAsync(() => get('/api/certs/mine'), []);
  const [applyFor, setApplyFor] = useState<{ certTypeId: number; level: number } | null>(null);
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string>();

  const held = new Map<number, any>((data?.certs ?? []).map((c: any) => [c.cert_type_id, c]));
  const pending = new Set((data?.applications ?? []).filter((a: any) => a.status === 'pending').map((a: any) => a.cert_type_id));
  const pass = meta?.params.cert_pass_score ?? 60;

  const openApply = (certTypeId: number, curLevel: number) => {
    setErr(undefined);
    form.resetFields();
    form.setFieldsValue({ certTypeId, targetLevel: curLevel + 1 });
    setApplyFor({ certTypeId, level: curLevel + 1 });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSubmitting(true);
    setErr(undefined);
    try {
      await post('/api/cert-applications', v);
      setApplyFor(null);
      void reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const withdraw = (a: any) =>
    modal.confirm({
      title: '撤回这份申请？',
      okText: '撤回',
      onOk: async () => {
        if (await act(post(`/api/cert-applications/${a.app_id}/withdraw`), '已撤回')) void reload();
      },
    });

  return (
    <>
      <PageHeader title="操作资质" desc="设备按操作证等级开放使用。资质需逐级申请，考核成绩不低于及格线方可通过；有效期自审核通过起计算。" />
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        {meta?.certTypes.map((t) => {
          const c = held.get(t.cert_type_id);
          const effective = c?.effective;
          const level = effective ? c.level : 0;
          // 过期但未吊销的证书可以按原等级续期
          const renewable = c && !effective && c.status === 'valid';
          const soon = effective && tz(c.expires_at).diff(now(), 'day') < 30;
          return (
            <Col key={t.cert_type_id} xs={24} md={12} xl={8} xxl={6}>
              <div className={`cert-card ${effective ? 'held' : ''}`}>
                <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                  <Space>
                    <SafetyCertificateOutlined style={{ color: effective ? '#176451' : '#9ca3af', fontSize: 18 }} />
                    <b>{t.name}</b>
                  </Space>
                  {effective ? (
                    <Tag color={soon ? 'orange' : 'blue'} bordered={false}>{level} 级 · {LEVEL_TEXT[level]}</Tag>
                  ) : c && c.status === 'revoked' ? (
                    <Tag color="red" bordered={false}>已吊销</Tag>
                  ) : c ? (
                    <Tag bordered={false}>已过期</Tag>
                  ) : (
                    <Tag bordered={false}>未持有</Tag>
                  )}
                </Space>
                <LevelDots level={level} max={t.max_level} />
                <div className="muted" style={{ fontSize: 12, minHeight: 36 }}>{t.description}</div>
                <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {effective ? `有效期至 ${tz(c.expires_at).format('YYYY-MM-DD')}`
                      : renewable ? `${c.level} 级已于 ${tz(c.expires_at).format('YYYY-MM-DD')} 过期`
                      : `有效期 ${t.validity_months} 个月`}
                  </span>
                  {pending.has(t.cert_type_id) ? (
                    <Tag color="orange" bordered={false}>审核中</Tag>
                  ) : renewable ? (
                    <Button size="small" type="primary" onClick={() => openApply(t.cert_type_id, c.level - 1)}>申请续期 {c.level} 级</Button>
                  ) : level < t.max_level ? (
                    <Button size="small" type={effective ? 'default' : 'primary'} onClick={() => openApply(t.cert_type_id, level)}>
                      {effective ? `申请升 ${level + 1} 级` : '申请'}
                    </Button>
                  ) : (
                    <span className="muted" style={{ fontSize: 12 }}>已是最高级</span>
                  )}
                </Space>
              </div>
            </Col>
          );
        })}
      </Row>

      <div className="section-title">申请记录</div>
      <div className="table-card">
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="app_id"
          loading={loading}
          dataSource={data?.applications}
          pagination={{ pageSize: 8 }}
          columns={[
            { title: '操作证', dataIndex: 'cert_name' },
            { title: '申请等级', dataIndex: 'target_level', render: (v) => `${v} 级` },
            { title: '培训学时', dataIndex: 'training_hours' },
            { title: '考核成绩', dataIndex: 'exam_score', render: (v) => <span style={{ color: v < pass ? '#ba4842' : undefined }}>{v}</span> },
            { title: '状态', dataIndex: 'status', render: (v) => <StatusTag map={APP_STATUS} value={v} /> },
            { title: '审核意见', render: (_, a: any) => (a.reviewer_name ? `${a.reviewer_name}：${a.review_comment ?? '—'}` : '—'), ellipsis: true },
            { title: '提交时间', dataIndex: 'created_at', render: fmtDateTime },
            { title: '', render: (_, a: any) => a.status === 'pending' && <Button size="small" type="text" danger onClick={() => withdraw(a)}>撤回</Button> },
          ]}
        />
      </div>

      <Modal title="申请操作资质" open={!!applyFor} onOk={submit} onCancel={() => setApplyFor(null)} confirmLoading={submitting} okText="提交申请" destroyOnClose>
        {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical">
          <Form.Item name="certTypeId" label="操作证类型">
            <Select disabled options={meta?.certTypes.map((t) => ({ value: t.cert_type_id, label: t.name }))} />
          </Form.Item>
          <Form.Item name="targetLevel" label="申请等级" extra="资质需逐级申请；过期的证书可按原等级续期">
            <InputNumber disabled addonAfter="级" style={{ width: '100%' }} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="trainingHours" label="培训学时" rules={[{ required: true, message: '请填写' }]}>
                <InputNumber min={0} max={999} step={0.5} addonAfter="小时" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="examScore" label="上机考核成绩" rules={[{ required: true, message: '请填写' }]} extra={`及格线 ${pass} 分`}>
                <InputNumber min={0} max={100} step={0.5} addonAfter="分" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="statement" label="培训与操作经历" rules={[{ required: true, min: 10, message: '不少于 10 个字' }]}>
            <Input.TextArea rows={4} maxLength={500} showCount placeholder="说明参加过的培训、独立操作的次数和样品类型等" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
