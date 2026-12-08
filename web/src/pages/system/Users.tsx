import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, Modal, Select, Space, Switch, Table, Tag } from 'antd';
import { useState } from 'react';
import { get, post, put } from '../../api';
import { useAuth } from '../../auth';
import PageHeader from '../../components/PageHeader';
import StatusTag from '../../components/StatusTag';
import { CREDIT_STATE, ROLE_LABEL } from '../../constants';
import { useAsync } from '../../hooks';
import { fmtDateTime } from '../../time';

export default function Users() {
  const { me, meta } = useAuth();
  const { message } = App.useApp();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string>();
  const list = useAsync(() => get<any[]>('/api/admin/users', { q, role }), [q, role]);
  const [edit, setEdit] = useState<any>(null); // {} 表示新建
  const [pwd, setPwd] = useState<any>(null);
  const [err, setErr] = useState<string>();
  const [form] = Form.useForm();
  const [pform] = Form.useForm();

  const openEdit = (u: any) => {
    setErr(undefined);
    form.resetFields();
    if (u.user_id) form.setFieldsValue({ account: u.account, name: u.name, role: u.role, deptId: u.dept_id, email: u.email, phone: u.phone, isActive: u.is_active });
    else form.setFieldsValue({ role: 'student', isActive: true });
    setEdit(u);
  };

  const save = async () => {
    const v = await form.validateFields();
    setErr(undefined);
    try {
      if (edit.user_id) await put(`/api/admin/users/${edit.user_id}`, { name: v.name, role: v.role, deptId: v.deptId, email: v.email ?? '', phone: v.phone ?? '', isActive: v.isActive });
      else await post('/api/admin/users', { account: v.account, name: v.name, role: v.role, deptId: v.deptId, email: v.email ?? '', phone: v.phone ?? '', password: v.password });
      message.success('已保存');
      setEdit(null);
      void list.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const resetPwd = async () => {
    const v = await pform.validateFields();
    try {
      await post(`/api/admin/users/${pwd.user_id}/reset-password`, { password: v.password });
      message.success('密码已重置');
      setPwd(null);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader title="用户管理" desc="停用账号后，该用户已登录的会话立即失效。仍负责实验室的设备管理员不能改为普通角色。"
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit({})}>新建用户</Button>} />
      <div className="filter-bar">
        <Input.Search allowClear placeholder="姓名或学号/工号" style={{ width: 240 }} onSearch={(v) => setQ(v.trim())} />
        <Select allowClear placeholder="全部角色" style={{ width: 140 }} value={role} onChange={setRole}
          options={Object.entries(ROLE_LABEL).map(([k, v]) => ({ value: k, label: v }))} />
      </div>
      <div className="table-card">
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="user_id"
          loading={list.loading}
          dataSource={list.data}
          pagination={{ pageSize: 12, showTotal: (t) => `共 ${t} 人` }}
          columns={[
            { title: '账号', dataIndex: 'account', render: (v) => <span className="mono">{v}</span> },
            { title: '姓名', dataIndex: 'name' },
            { title: '角色', dataIndex: 'role', render: (v) => <Tag bordered={false} color={v === 'sys_admin' ? 'purple' : v === 'lab_admin' ? 'blue' : v === 'teacher' ? 'cyan' : 'default'}>{ROLE_LABEL[v]}</Tag> },
            { title: '院系', dataIndex: 'dept_name' },
            { title: '信用', render: (_, u: any) => <Space size={4}><StatusTag map={CREDIT_STATE} value={u.credit_state} />{u.recent_points > 0 && <span className="muted">{u.recent_points} 分</span>}</Space> },
            { title: '预约次数', dataIndex: 'res_count' },
            { title: '状态', dataIndex: 'is_active', render: (v) => (v ? <Tag color="green" bordered={false}>正常</Tag> : <Tag bordered={false}>已停用</Tag>) },
            { title: '创建时间', dataIndex: 'created_at', render: fmtDateTime, responsive: ['xxl'] },
            {
              title: '操作',
              render: (_, u: any) => (
                <Space size={4}>
                  <Button size="small" type="link" onClick={() => openEdit(u)}>编辑</Button>
                  <Button size="small" type="link" onClick={() => { pform.resetFields(); setPwd(u); }}>重置密码</Button>
                </Space>
              ),
            },
          ]}
        />
      </div>
      <Modal open={!!edit} title={edit?.user_id ? `编辑用户 · ${edit.name}` : '新建用户'} onOk={save} onCancel={() => setEdit(null)} okText="保存" destroyOnClose>
        {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="account" label="学号 / 工号" rules={[{ required: true, pattern: /^[A-Za-z0-9_]{3,20}$/, message: '3–20 位字母、数字或下划线' }]}>
            <Input disabled={!!edit?.user_id} className="mono" />
          </Form.Item>
          <Form.Item name="name" label="姓名" rules={[{ required: true, whitespace: true, max: 32 }]}><Input /></Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="role" label="角色" rules={[{ required: true }]} style={{ width: 200 }}>
              <Select options={Object.entries(ROLE_LABEL).map(([k, v]) => ({ value: k, label: v }))} disabled={edit?.user_id === me?.user_id} />
            </Form.Item>
            <Form.Item name="deptId" label="院系" rules={[{ required: true }]} style={{ width: 252 }}>
              <Select options={meta?.departments.map((d) => ({ value: d.dept_id, label: d.name }))} />
            </Form.Item>
          </Space>
          <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}><Input /></Form.Item>
          <Form.Item name="phone" label="电话" rules={[{ pattern: /^[0-9+-]{6,20}$/, message: '电话格式不正确' }]}><Input /></Form.Item>
          {edit?.user_id ? (
            <Form.Item name="isActive" label="账号状态" valuePropName="checked">
              <Switch checkedChildren="正常" unCheckedChildren="停用" disabled={edit?.user_id === me?.user_id} />
            </Form.Item>
          ) : (
            <Form.Item name="password" label="初始密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}><Input.Password /></Form.Item>
          )}
        </Form>
      </Modal>
      <Modal open={!!pwd} title={`重置密码 · ${pwd?.name ?? ''}`} onOk={resetPwd} onCancel={() => setPwd(null)} okText="重置" destroyOnClose>
        <Form form={pform} layout="vertical" preserve={false}>
          <Form.Item name="password" label="新密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}><Input.Password /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
