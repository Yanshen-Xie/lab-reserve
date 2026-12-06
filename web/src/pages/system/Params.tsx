import { Alert, App, Button, Card, Form, InputNumber } from 'antd';
import { useEffect } from 'react';
import { get, put } from '../../api';
import { useAuth } from '../../auth';
import PageHeader from '../../components/PageHeader';
import { useAsync } from '../../hooks';

const UNIT: Record<string, string> = {
  max_active_reservations: '个', max_waitlist_entries: '条', cancel_free_hours: '小时', checkin_early_min: '分钟', noshow_grace_min: '分钟',
  overtime_grace_min: '分钟', autocheckout_min: '分钟', offer_window_min: '分钟', violation_window_days: '天', suspend_threshold: '分',
  suspend_days: '天', appeal_days: '天', cert_pass_score: '分', remind_before_min: '分钟', cert_remind_days: '天',
};

export default function Params() {
  const { refresh } = useAuth();
  const { message } = App.useApp();
  const { data } = useAsync(() => get<any[]>('/api/admin/params'), []);
  const [form] = Form.useForm();
  useEffect(() => {
    if (data) form.setFieldsValue(Object.fromEntries(data.map((p) => [p.param_key, Number(p.param_value)])));
  }, [data, form]);

  const save = async () => {
    const v = await form.validateFields();
    try {
      await put('/api/admin/params', v);
      message.success('已保存，新规则立即生效');
      void refresh();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="业务参数" desc="这些阈值由存储过程在执行时读取，修改后无需重启即可生效。" extra={<Button type="primary" onClick={save}>保存</Button>} />
      <Alert type="info" showIcon style={{ marginBottom: 16 }} message="修改只影响之后发生的业务；已记录的违规、已生成的暂停不会追溯调整。" />
      <Card>
        <Form form={form} layout="horizontal" labelCol={{ flex: '320px' }} labelAlign="left" colon={false}>
          {data?.map((p) => (
            <Form.Item key={p.param_key} name={p.param_key} label={<span>{p.description}<span className="muted mono" style={{ marginLeft: 8, fontSize: 12 }}>{p.param_key}</span></span>}
              rules={[{ required: true }]}>
              <InputNumber min={0} max={100000} addonAfter={UNIT[p.param_key]} style={{ width: 200 }} />
            </Form.Item>
          ))}
        </Form>
      </Card>
    </>
  );
}
