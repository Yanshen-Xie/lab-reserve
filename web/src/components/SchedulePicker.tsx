import { Alert, DatePicker, Form, Modal, Select } from 'antd';
import { useEffect } from 'react';
import { minutesText, now, toMinutes, type Dayjs } from '../time';

interface Props {
  open: boolean;
  device: {
    min_slot_min: number;
    max_slot_min: number;
    slot_step_min: number;
    max_advance_days: number;
    openHours: { weekday: number; open_time: string; close_time: string }[];
  };
  onClose: () => void;
  onSelect: (start: Dayjs, end: Dayjs) => void;
}

export default function SchedulePicker({ open, device, onClose, onSelect }: Props) {
  const [form] = Form.useForm();
  const date: Dayjs | undefined = Form.useWatch('date', form);
  const start: number | undefined = Form.useWatch('start', form);
  useEffect(() => { if (open) form.resetFields(); }, [open, form]);
  const hoursFor = (d: Dayjs) => device.openHours.find((h) => h.weekday === (d.day() || 7));
  const hours = date ? hoursFor(date) : undefined;
  const starts: { value: number; label: string }[] = [];
  const ends: { value: number; label: string }[] = [];
  if (date && hours) {
    const close = toMinutes(hours.close_time);
    for (let m = Math.ceil(toMinutes(hours.open_time) / device.slot_step_min) * device.slot_step_min; m + device.min_slot_min <= close; m += device.slot_step_min) {
      if (date.startOf('day').add(m, 'minute').isAfter(now())) starts.push({ value: m, label: minutesText(m) });
    }
    if (start !== undefined) {
      for (let m = start + device.min_slot_min; m <= Math.min(start + device.max_slot_min, close); m += device.slot_step_min) ends.push({ value: m, label: `${minutesText(m)} · ${m - start} 分钟` });
    }
  }
  const submit = async () => {
    const v = await form.validateFields();
    onSelect(v.date.startOf('day').add(v.start, 'minute'), v.date.startOf('day').add(v.end, 'minute'));
    onClose();
  };
  return <Modal title="选择预约时段" open={open} onCancel={onClose} onOk={submit} okText="下一步，填写用途" destroyOnClose>
    <p className="muted">也可以在周排期的空白处拖选。已占用的时段可点击加入候补。</p>
    <Form form={form} layout="vertical" onValuesChange={(changed) => {
      if ('date' in changed) form.setFieldsValue({ start: undefined, end: undefined });
      else if ('start' in changed) form.setFieldValue('end', undefined);
    }}>
      <Form.Item name="date" label="预约日期" rules={[{ required: true, message: '请选择预约日期' }]}>
        <DatePicker style={{ width: '100%' }} allowClear={false} disabledDate={(d) => d.isBefore(now(), 'day') || d.isAfter(now().add(device.max_advance_days, 'day'), 'day') || !hoursFor(d)} />
      </Form.Item>
      <div className="time-picker-row">
        <Form.Item name="start" label="开始时间" rules={[{ required: true, message: '请选择开始时间' }]}><Select placeholder="选择开始时间" disabled={!date} options={starts} /></Form.Item>
        <Form.Item name="end" label="结束时间" rules={[{ required: true, message: '请选择结束时间' }]}><Select placeholder="选择结束时间" disabled={start === undefined} options={ends} /></Form.Item>
      </div>
    </Form>
    <Alert type="info" showIcon message={`单次 ${device.min_slot_min}–${device.max_slot_min} 分钟，按 ${device.slot_step_min} 分钟对齐。提交时会核对开放时间、设备占用和操作资质。`} />
  </Modal>;
}
