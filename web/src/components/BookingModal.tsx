import { ClockCircleOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { Alert, App, Form, Input, Modal } from 'antd';
import { useEffect, useState } from 'react';
import { post } from '../api';
import type { Dayjs } from '../time';

export interface BookingTarget {
  mode: 'reserve' | 'waitlist';
  start: Dayjs;
  end: Dayjs;
}

interface Props {
  device: { device_id: number; name: string; needs_approval: boolean; lab_name: string; room: string };
  target: BookingTarget | null;
  onClose: () => void;
  onDone: (result: { mode: 'reserve' | 'waitlist'; id: number; status?: string; position?: number }) => void;
}

/** 预约确认 / 加入候补 共用的弹窗 */
export default function BookingModal({ device, target, onClose, onDone }: Props) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string>();

  useEffect(() => {
    setErr(undefined);
    if (target) form.setFieldsValue({ purpose: form.getFieldValue('purpose') });
  }, [target, form]);

  if (!target) return null;
  const minutes = target.end.diff(target.start, 'minute');
  const isWait = target.mode === 'waitlist';

  const submit = async () => {
    const { purpose } = await form.validateFields();
    setLoading(true);
    setErr(undefined);
    try {
      const body = { deviceId: device.device_id, start: target.start.format(), end: target.end.format(), purpose };
      if (isWait) {
        const r = await post<{ wait_id: number; position: number }>('/api/waitlist', body);
        message.success(`已加入候补，当前排第 ${r.position} 位`);
        onDone({ mode: 'waitlist', id: r.wait_id, position: r.position });
      } else {
        const r = await post<{ res_id: number; status: string }>('/api/reservations', body);
        message.success(r.status === 'pending' ? '预约已提交，等待管理员审批' : '预约成功');
        onDone({ mode: 'reserve', id: r.res_id, status: r.status });
      }
      form.resetFields();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open
      title={isWait ? '加入候补队列' : '确认预约'}
      okText={isWait ? '加入候补' : '提交预约'}
      onOk={submit}
      onCancel={onClose}
      confirmLoading={loading}
      destroyOnClose
    >
      <div className="card-soft" style={{ padding: '12px 16px', marginBottom: 16 }}>
        <div style={{ fontWeight: 600, fontSize: 15 }}>{device.name}</div>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{device.lab_name} · {device.room}</div>
        <div style={{ marginTop: 10, fontSize: 15 }}>
          <ClockCircleOutlined style={{ color: '#176451', marginRight: 8 }} />
          {target.start.format('M月D日 dddd HH:mm')} – {target.end.format('HH:mm')}
          <span className="muted" style={{ marginLeft: 8 }}>共 {minutes} 分钟</span>
        </div>
      </div>
      {isWait ? (
        <Alert type="info" showIcon icon={<InfoCircleOutlined />} style={{ marginBottom: 16 }}
          message="该时段已被占用。加入候补后，一旦时段被释放，系统按排队先后把名额分配给你，并通知你在限定时间内确认。" />
      ) : device.needs_approval ? (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="该设备的预约需要实验室管理员审批，审批通过前时段为你保留。" />
      ) : null}
      {err && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={err} />}
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item name="purpose" label="实验用途" rules={[{ required: true, whitespace: true, message: '请填写实验用途' }, { max: 200, message: '最多 200 字' }]}>
          <Input.TextArea rows={3} showCount maxLength={200} placeholder="例如：纳米颗粒形貌表征，样品 6 个，已做喷金处理" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
