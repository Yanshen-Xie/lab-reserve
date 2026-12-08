import { Alert, App, Button, Card, Col, Empty, Form, Input, Modal, Progress, Row, Table, Tag, Timeline } from 'antd';
import { useState } from 'react';
import { get, post } from '../api';
import { useAuth } from '../auth';
import PageHeader from '../components/PageHeader';
import StatusTag from '../components/StatusTag';
import { CREDIT_STATE, VIO_STATUS } from '../constants';
import { useAsync } from '../hooks';
import { fmtDateTime, now, tz } from '../time';

export default function MyCredit() {
  const { meta, refresh } = useAuth();
  const { message } = App.useApp();
  const { data, loading, reload } = useAsync(() => get('/api/violations/mine'), []);
  const [appeal, setAppeal] = useState<any>(null);
  const [form] = Form.useForm();
  const threshold = meta?.params.suspend_threshold ?? 6;
  const windowDays = meta?.params.violation_window_days ?? 90;
  const c = data?.credit;
  const pct = c ? Math.min(100, Math.round((c.recent_points / threshold) * 100)) : 0;
  const pctColor = pct >= 100 ? '#ba4842' : pct >= 50 ? '#a36b1f' : '#23745b';

  const submitAppeal = async () => {
    const { reason } = await form.validateFields();
    try {
      await post(`/api/violations/${appeal.vio_id}/appeal`, { reason });
      message.success('申诉已提交，等待管理员处理');
      setAppeal(null);
      void reload();
      void refresh();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="信用与违规" desc={`近 ${windowDays} 天违规分累计达到 ${threshold} 分将暂停预约资格 ${meta?.params.suspend_days ?? 14} 天；违规记录可在 ${meta?.params.appeal_days ?? 7} 天内申诉一次。`} />
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={24} lg={9}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              {/* 满 100% 时进度条默认显示为"成功"绿色，这里固定为普通状态并自己指定颜色 */}
              <Progress type="dashboard" percent={pct} size={130} status="normal" strokeColor={pctColor}
                format={() => <div><div style={{ fontSize: 28, fontWeight: 600, color: pctColor }}>{c?.recent_points ?? 0}</div><div style={{ fontSize: 12 }} className="muted">/ {threshold} 分</div></div>} />
              <div>
                {c && <Tag color={CREDIT_STATE[c.credit_state].color} bordered={false} style={{ fontSize: 14, padding: '2px 10px' }}>{CREDIT_STATE[c.credit_state].label}</Tag>}
                <div className="muted" style={{ marginTop: 10, fontSize: 13 }}>近 {windowDays} 天 {c?.recent_count ?? 0} 条有效违规</div>
                {c?.suspended_until && <div style={{ marginTop: 6, color: '#ba4842' }}>暂停至 {fmtDateTime(c.suspended_until)}</div>}
              </div>
            </div>
          </Card>
        </Col>
        <Col xs={24} lg={15}>
          <Card title="扣分规则" styles={{ body: { paddingTop: 8 } }}>
            {meta?.violationTypes.map((t) => (
              <div key={t.code} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef0f3' }}>
                <span><b>{t.name}</b><span className="muted" style={{ marginLeft: 10, fontSize: 13 }}>{t.description}</span></span>
                <Tag color="red" bordered={false}>{t.default_points} 分</Tag>
              </div>
            ))}
          </Card>
        </Col>
      </Row>
      {c?.credit_state === 'suspended' && (
        <Alert type="error" showIcon style={{ marginBottom: 16 }} message="你的预约资格处于暂停期" description="暂停期间不能预约或加入候补，已有的未开始预约已被撤销。申诉成功使分数回落到暂停线以下时会自动恢复。" />
      )}
      <Row gutter={16}>
        <Col xs={24} xl={16}>
          <div className="section-title">违规记录</div>
          <div className="table-card">
            <Table
              scroll={{ x: 'max-content' }}
              rowKey="vio_id"
              loading={loading}
              dataSource={data?.items}
              pagination={{ pageSize: 8 }}
              columns={[
                { title: '类型', render: (_, v: any) => <span>{v.type_name} <Tag color="red" bordered={false}>{v.points} 分</Tag></span> },
                { title: '说明', dataIndex: 'description', ellipsis: true },
                { title: '记录时间', dataIndex: 'created_at', render: fmtDateTime },
                { title: '状态', render: (_, v: any) => <StatusTag map={VIO_STATUS} value={v.status} /> },
                {
                  title: '申诉',
                  render: (_, v: any) =>
                    v.appealed_at ? (
                      <span className="muted" style={{ fontSize: 12 }}>{v.handle_comment ? `处理意见：${v.handle_comment}` : '已提交'}</span>
                    ) : v.status === 'valid' && tz(v.appeal_deadline).isAfter(now()) ? (
                      <Button size="small" onClick={() => { form.resetFields(); setAppeal(v); }}>申诉</Button>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>已过申诉期</span>
                    ),
                },
              ]}
            />
          </div>
        </Col>
        <Col xs={24} xl={8}>
          <div className="section-title">暂停记录</div>
          <Card>
            {data?.suspensions?.length ? (
              <Timeline
                items={data.suspensions.map((s: any) => ({
                  color: s.lifted_at ? 'gray' : tz(s.end_at).isAfter(now()) ? 'red' : 'gray',
                  children: (
                    <div>
                      <div>{tz(s.start_at).format('M月D日')} – {tz(s.end_at).format('M月D日')}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{s.reason}</div>
                      {s.lifted_at && <div style={{ fontSize: 12, color: '#23745b' }}>已于 {fmtDateTime(s.lifted_at)} 解除</div>}
                    </div>
                  ),
                }))}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有暂停记录" />
            )}
          </Card>
        </Col>
      </Row>
      <Modal title="提交申诉" open={!!appeal} onOk={submitAppeal} onCancel={() => setAppeal(null)} okText="提交" destroyOnClose>
        {appeal && (
          <div className="card-soft" style={{ padding: 12, marginBottom: 16 }}>
            <b>{appeal.type_name}</b>（{appeal.points} 分）
            <div className="muted" style={{ fontSize: 13 }}>{appeal.description}</div>
          </div>
        )}
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="reason" label="申诉理由" rules={[{ required: true, min: 5, message: '不少于 5 个字' }]}>
            <Input.TextArea rows={4} maxLength={300} showCount placeholder="说明情况并尽量附上可核实的信息" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
