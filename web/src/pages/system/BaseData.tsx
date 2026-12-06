import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Table, Tabs } from 'antd';
import { useEffect, useState } from 'react';
import { get, post, put } from '../../api';
import { useAuth } from '../../auth';
import PageHeader from '../../components/PageHeader';

type Kind = 'labs' | 'categories' | 'certTypes' | 'departments';
const TITLE: Record<Kind, string> = { labs: '实验室', categories: '设备分类', certTypes: '操作证类型', departments: '院系' };
const API: Record<Kind, string> = { labs: 'labs', categories: 'categories', certTypes: 'cert-types', departments: 'departments' };
const KEY: Record<Kind, string> = { labs: 'lab_id', categories: 'category_id', certTypes: 'cert_type_id', departments: 'dept_id' };

/** 基础数据：院系、实验室、设备分类、操作证类型的新增与修改（删除会破坏历史记录，不提供） */
export default function BaseData() {
  const { meta, refresh } = useAuth();
  const { message } = App.useApp();
  const [kind, setKind] = useState<Kind>('labs');
  const [edit, setEdit] = useState<any>(null);
  const [admins, setAdmins] = useState<any[]>([]);
  const [err, setErr] = useState<string>();
  const [form] = Form.useForm();

  useEffect(() => {
    get<any[]>('/api/admin/users').then((u) => setAdmins(u.filter((x) => ['lab_admin', 'sys_admin'].includes(x.role) && x.is_active)));
  }, []);

  const open = (row: any) => {
    setErr(undefined);
    form.resetFields();
    if (row) {
      form.setFieldsValue({
        labs: { name: row.name, building: row.building, room: row.room, deptId: row.dept_id, managerId: row.manager_id },
        categories: { name: row.name, description: row.description },
        certTypes: { code: row.code, name: row.name, description: row.description, maxLevel: row.max_level, validityMonths: row.validity_months },
        departments: { code: row.code, name: row.name },
      }[kind]);
    } else if (kind === 'certTypes') {
      form.setFieldsValue({ maxLevel: 3, validityMonths: 24 });
    }
    setEdit(row ?? {});
  };

  const save = async () => {
    const v = await form.validateFields();
    setErr(undefined);
    try {
      const id = edit?.[KEY[kind]];
      if (id) await put(`/api/admin/${API[kind]}/${id}`, v);
      else await post(`/api/admin/${API[kind]}`, v);
      message.success('已保存');
      setEdit(null);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const data = { labs: meta?.labs, categories: meta?.categories, certTypes: meta?.certTypes, departments: meta?.departments }[kind] ?? [];
  const deptName = (id: number) => meta?.departments.find((d) => d.dept_id === id)?.name;
  const columns: Record<Kind, any[]> = {
    labs: [
      { title: '名称', dataIndex: 'name' }, { title: '位置', render: (_: unknown, r: any) => `${r.building} ${r.room}` },
      { title: '院系', render: (_: unknown, r: any) => deptName(r.dept_id) }, { title: '负责人', dataIndex: 'manager_name' },
      { title: '设备数', dataIndex: 'device_count' },
    ],
    categories: [{ title: '名称', dataIndex: 'name' }, { title: '说明', dataIndex: 'description' }],
    certTypes: [
      { title: '代码', dataIndex: 'code', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'name' },
      { title: '最高等级', dataIndex: 'max_level', render: (v: number) => `${v} 级` }, { title: '有效期', dataIndex: 'validity_months', render: (v: number) => `${v} 个月` },
      { title: '说明', dataIndex: 'description', ellipsis: true },
    ],
    departments: [{ title: '代码', dataIndex: 'code', render: (v: string) => <span className="mono">{v}</span> }, { title: '名称', dataIndex: 'name' }],
  };

  return (
    <>
      <PageHeader title="基础数据" desc="已被设备、用户或历史记录引用的数据只能修改不能删除，保证历史记录完整。"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => open(null)}>新增{TITLE[kind]}</Button>} />
      <div className="table-card" style={{ padding: '4px 16px 16px' }}>
        <Tabs activeKey={kind} onChange={(k) => setKind(k as Kind)} items={(Object.keys(TITLE) as Kind[]).map((k) => ({ key: k, label: TITLE[k] }))} />
        <Table rowKey={KEY[kind]} dataSource={data as any[]} pagination={false}
          columns={[...columns[kind], { title: '', width: 80, render: (_: unknown, r: any) => <Button size="small" type="link" onClick={() => open(r)}>编辑</Button> }]} />
      </div>
      <Modal open={!!edit} title={`${edit?.[KEY[kind]] ? '编辑' : '新增'}${TITLE[kind]}`} onOk={save} onCancel={() => setEdit(null)} okText="保存" destroyOnClose>
        {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" preserve={false}>
          {(kind === 'certTypes' || kind === 'departments') && (
            <Form.Item name="code" label="代码" rules={[{ required: true, pattern: kind === 'certTypes' ? /^[A-Z0-9_]{2,16}$/ : /^[A-Za-z0-9_]{2,16}$/, message: kind === 'certTypes' ? '2–16 位大写字母或数字' : '2–16 位字母或数字' }]}>
              <Input className="mono" />
            </Form.Item>
          )}
          <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true, min: 2 }]}><Input /></Form.Item>
          {kind === 'labs' && (
            <>
              <Form.Item name="building" label="楼宇" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
              <Form.Item name="room" label="房间号" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
              <Form.Item name="deptId" label="所属院系" rules={[{ required: true }]}>
                <Select options={meta?.departments.map((d) => ({ value: d.dept_id, label: d.name }))} />
              </Form.Item>
              <Form.Item name="managerId" label="负责人" rules={[{ required: true }]} extra="只能选择设备管理员或系统管理员">
                <Select showSearch optionFilterProp="label" options={admins.map((u) => ({ value: u.user_id, label: `${u.name}（${u.account}）` }))} />
              </Form.Item>
            </>
          )}
          {(kind === 'categories' || kind === 'certTypes') && (
            <Form.Item name="description" label="说明"><Input.TextArea rows={2} maxLength={200} /></Form.Item>
          )}
          {kind === 'certTypes' && (
            <>
              <Form.Item name="maxLevel" label="最高等级" rules={[{ required: true }]} extra="已有设备要求或持证高于新等级时不能降低">
                <InputNumber min={1} max={5} addonAfter="级" />
              </Form.Item>
              <Form.Item name="validityMonths" label="有效期" rules={[{ required: true }]}><InputNumber min={1} max={120} addonAfter="个月" /></Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </>
  );
}
