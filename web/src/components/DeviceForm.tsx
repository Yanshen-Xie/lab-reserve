import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Col, DatePicker, Divider, Drawer, Form, Input, InputNumber, Row, Select, Space, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { get, post, put } from '../api';
import { useAuth } from '../auth';
import { WEEKDAY } from '../constants';
import { dayjs } from '../time';

const TIMES = Array.from({ length: 49 }, (_, i) => {
  const m = i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});

interface Props {
  open: boolean;
  deviceId?: number; // 不传表示新建
  onClose: () => void;
  onSaved: () => void;
}

/** 新建 / 编辑设备：基本信息、技术参数、资质要求、每周开放时间，一次提交在一个事务里保存 */
export default function DeviceForm({ open, deviceId, onClose, onSaved }: Props) {
  const { me, meta, isSys } = useAuth();
  const [form] = Form.useForm();
  const [err, setErr] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErr(undefined);
    form.resetFields();
    if (!deviceId) {
      form.setFieldsValue({
        labId: me?.managedLabs[0]?.lab_id, needsApproval: false, slotStepMin: 30, minSlotMin: 30, maxSlotMin: 240, maxAdvanceDays: 14,
        params: [{}], requirements: [{ certTypeId: meta?.certTypes[0]?.cert_type_id, minLevel: 1 }],
        hours: [1, 2, 3, 4, 5, 6, 7].map((w) => ({ weekday: w, enabled: w <= 5, open: '08:00', close: '22:00' })),
      });
      return;
    }
    get(`/api/devices/${deviceId}`).then((d) => {
      form.setFieldsValue({
        assetNo: d.asset_no, name: d.name, model: d.model, manufacturer: d.manufacturer, categoryId: d.category_id, labId: d.lab_id,
        needsApproval: d.needs_approval, slotStepMin: d.slot_step_min, minSlotMin: d.min_slot_min, maxSlotMin: d.max_slot_min,
        maxAdvanceDays: d.max_advance_days, purchaseValue: d.purchase_value, purchaseDate: dayjs(d.purchase_date), description: d.description,
        params: d.params.map((p: any) => ({ name: p.param_name, value: p.param_value, unit: p.unit })),
        requirements: d.requirements.map((r: any) => ({ certTypeId: r.cert_type_id, minLevel: r.min_level })),
        hours: [1, 2, 3, 4, 5, 6, 7].map((w) => {
          const h = d.openHours.find((x: any) => x.weekday === w);
          return { weekday: w, enabled: !!h, open: h?.open_time ?? '08:00', close: h?.close_time ?? '22:00' };
        }),
      });
    });
  }, [open, deviceId, form, me, meta]);

  const labs = (meta?.labs ?? []).filter((l) => isSys || me?.managedLabs.some((m) => m.lab_id === l.lab_id));

  const save = async () => {
    const v = await form.validateFields();
    const body = {
      assetNo: v.assetNo, name: v.name, model: v.model, manufacturer: v.manufacturer, categoryId: v.categoryId, labId: v.labId,
      needsApproval: v.needsApproval, slotStepMin: v.slotStepMin, minSlotMin: v.minSlotMin, maxSlotMin: v.maxSlotMin,
      maxAdvanceDays: v.maxAdvanceDays, purchaseValue: v.purchaseValue, purchaseDate: v.purchaseDate.format('YYYY-MM-DD'),
      description: v.description || null,
      params: (v.params ?? []).filter((p: any) => p?.name && p?.value),
      requirements: (v.requirements ?? []).filter((r: any) => r?.certTypeId),
      openHours: v.hours.filter((h: any) => h.enabled).map((h: any) => ({ weekday: h.weekday, openTime: h.open, closeTime: h.close })),
    };
    setSaving(true);
    setErr(undefined);
    try {
      if (deviceId) await put(`/api/devices/${deviceId}`, body);
      else await post('/api/devices', body);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      width={720}
      title={deviceId ? '编辑设备' : '新建设备'}
      onClose={onClose}
      destroyOnClose
      extra={<Space><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={save}>保存</Button></Space>}
    >
      {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 16 }} />}
      {deviceId && <Alert type="info" showIcon message="保存后，新预约规则立即生效。不符合规则的未开始预约和候补会结束，并通知相应用户。" style={{ marginBottom: 16 }} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Row gutter={12}>
          <Col span={12}><Form.Item name="name" label="设备名称" rules={[{ required: true, min: 2, max: 64 }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="assetNo" label="资产编号" rules={[{ required: true, min: 3, max: 20 }]}><Input className="mono" /></Form.Item></Col>
          <Col span={12}><Form.Item name="model" label="型号" rules={[{ required: true, max: 64 }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="manufacturer" label="厂商" rules={[{ required: true, max: 64 }]}><Input /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="categoryId" label="分类" rules={[{ required: true }]}>
              <Select options={meta?.categories.map((c) => ({ value: c.category_id, label: c.name }))} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="labId" label="所在实验室" rules={[{ required: true }]}>
              <Select options={labs.map((l) => ({ value: l.lab_id, label: `${l.name}（${l.building} ${l.room}）` }))} />
            </Form.Item>
          </Col>
          <Col span={12}><Form.Item name="purchaseValue" label="原值（元）" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="purchaseDate" label="购置日期" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={24}><Form.Item name="description" label="简介"><Input.TextArea rows={2} maxLength={1000} /></Form.Item></Col>
        </Row>

        <Divider orientation="left" plain>预约规则</Divider>
        <Row gutter={12}>
          <Col span={6}>
            <Form.Item name="slotStepMin" label="时间粒度" rules={[{ required: true }]}>
              <Select options={[15, 30, 60].map((v) => ({ value: v, label: `${v} 分钟` }))} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="minSlotMin" label="最短时长" dependencies={['slotStepMin']}
              rules={[{ required: true }, ({ getFieldValue }) => ({ validator: (_, v) => (v % getFieldValue('slotStepMin') === 0 ? Promise.resolve() : Promise.reject(new Error('须为粒度的整数倍'))) })]}>
              <InputNumber min={15} max={720} addonAfter="分" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="maxSlotMin" label="最长时长" dependencies={['minSlotMin', 'slotStepMin']}
              rules={[{ required: true }, ({ getFieldValue }) => ({
                validator: (_, v) => v < getFieldValue('minSlotMin') ? Promise.reject(new Error('不能小于最短时长'))
                  : v % getFieldValue('slotStepMin') !== 0 ? Promise.reject(new Error('须为粒度的整数倍')) : Promise.resolve(),
              })]}>
              <InputNumber min={15} max={720} addonAfter="分" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="maxAdvanceDays" label="最多提前" rules={[{ required: true }]}>
              <InputNumber min={1} max={90} addonAfter="天" style={{ width: '100%' }} />
            </Form.Item>
          </Col>
          <Col span={24}>
            <Form.Item name="needsApproval" label="预约需要管理员审批" valuePropName="checked"><Switch /></Form.Item>
          </Col>
        </Row>

        <Divider orientation="left" plain>每周开放时间</Divider>
        <Form.List name="hours">
          {(fields) => fields.map((f, i) => (
            <Space key={f.key} style={{ display: 'flex', marginBottom: 6 }} align="center">
              <span style={{ width: 40 }}>{WEEKDAY[i + 1]}</span>
              <Form.Item name={[f.name, 'enabled']} valuePropName="checked" noStyle><Switch size="small" /></Form.Item>
              <Form.Item noStyle shouldUpdate>
                {() => {
                  const on = form.getFieldValue(['hours', f.name, 'enabled']);
                  return (
                    <Space>
                      <Form.Item name={[f.name, 'open']} noStyle><Select disabled={!on} style={{ width: 96 }} options={TIMES.slice(0, 48).map((t) => ({ value: t, label: t }))} /></Form.Item>
                      <span className="muted">至</span>
                      <Form.Item name={[f.name, 'close']} noStyle
                        rules={[{ validator: (_, v) => (!on || v > form.getFieldValue(['hours', f.name, 'open']) ? Promise.resolve() : Promise.reject(new Error(`${WEEKDAY[i + 1]}关门时间须晚于开门时间`))) }]}>
                        <Select disabled={!on} style={{ width: 96 }} options={TIMES.slice(1).map((t) => ({ value: t, label: t }))} />
                      </Form.Item>
                      {!on && <span className="muted">不开放</span>}
                    </Space>
                  );
                }}
              </Form.Item>
            </Space>
          ))}
        </Form.List>

        <Divider orientation="left" plain>资质要求</Divider>
        <Form.List name="requirements">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f) => (
                <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
                  <Form.Item name={[f.name, 'certTypeId']} rules={[{ required: true, message: '选择操作证' }]}>
                    <Select style={{ width: 220 }} placeholder="操作证" options={meta?.certTypes.map((t) => ({ value: t.cert_type_id, label: t.name }))} />
                  </Form.Item>
                  <Form.Item noStyle shouldUpdate>
                    {() => {
                      const ct = meta?.certTypes.find((t) => t.cert_type_id === form.getFieldValue(['requirements', f.name, 'certTypeId']));
                      return (
                        <Form.Item name={[f.name, 'minLevel']} rules={[{ required: true }]}>
                          <Select style={{ width: 120 }} options={Array.from({ length: ct?.max_level ?? 3 }, (_, i) => ({ value: i + 1, label: `≥ ${i + 1} 级` }))} />
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                  <MinusCircleOutlined onClick={() => remove(f.name)} />
                </Space>
              ))}
              <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ minLevel: 1 })}>添加资质要求</Button>
            </>
          )}
        </Form.List>

        <Divider orientation="left" plain>技术参数</Divider>
        <Form.List name="params">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f) => (
                <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
                  <Form.Item name={[f.name, 'name']}><Input placeholder="参数名" style={{ width: 160 }} maxLength={32} /></Form.Item>
                  <Form.Item name={[f.name, 'value']}><Input placeholder="参数值" style={{ width: 260 }} maxLength={128} /></Form.Item>
                  <Form.Item name={[f.name, 'unit']}><Input placeholder="单位" style={{ width: 90 }} maxLength={16} /></Form.Item>
                  <MinusCircleOutlined onClick={() => remove(f.name)} />
                </Space>
              ))}
              <Button type="dashed" icon={<PlusOutlined />} onClick={() => add()}>添加参数</Button>
            </>
          )}
        </Form.List>
      </Form>
    </Drawer>
  );
}
