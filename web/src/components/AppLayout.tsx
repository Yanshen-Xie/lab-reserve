import {
  AppstoreOutlined, AuditOutlined, DatabaseOutlined, BarChartOutlined, CalendarOutlined, ClockCircleOutlined, DashboardOutlined,
  ExperimentOutlined, KeyOutlined, LogoutOutlined, SafetyCertificateOutlined, SettingOutlined, SolutionOutlined,
  StopOutlined, TeamOutlined, ToolOutlined, WarningOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Form, Input, Layout, Menu, Modal, Tag, type MenuProps } from 'antd';
import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { CREDIT_STATE, ROLE_LABEL } from '../constants';
import { useAction } from '../hooks';
import NotificationBell from './NotificationBell';

const { Sider, Header, Content } = Layout;

export default function AppLayout() {
  const { me, isAdmin, isSys, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const act = useAction();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [form] = Form.useForm();

  const items: MenuProps['items'] = [
    {
      type: 'group',
      label: '使用',
      children: [
        { key: '/', icon: <DashboardOutlined />, label: '工作台' },
        { key: '/devices', icon: <AppstoreOutlined />, label: '设备库' },
        { key: '/my/reservations', icon: <CalendarOutlined />, label: '我的预约' },
        { key: '/my/waitlist', icon: <ClockCircleOutlined />, label: '我的候补' },
        { key: '/my/certs', icon: <SafetyCertificateOutlined />, label: '操作资质' },
        { key: '/my/credit', icon: <WarningOutlined />, label: '信用与违规' },
      ],
    },
    ...(isAdmin
      ? [
          {
            type: 'group' as const,
            label: '管理',
            children: [
              { key: '/manage/reviews', icon: <AuditOutlined />, label: '预约审批' },
              { key: '/manage/certs', icon: <SolutionOutlined />, label: '资质审核' },
              { key: '/manage/devices', icon: <ToolOutlined />, label: '设备管理' },
              { key: '/manage/violations', icon: <ExperimentOutlined />, label: '违规与申诉' },
              { key: '/manage/stats', icon: <BarChartOutlined />, label: '统计报表' },
            ],
          },
        ]
      : []),
    ...(isSys
      ? [
          {
            type: 'group' as const,
            label: '系统',
            children: [
              { key: '/system/users', icon: <TeamOutlined />, label: '用户管理' },
              { key: '/system/suspensions', icon: <StopOutlined />, label: '暂停记录' },
              { key: '/system/base', icon: <DatabaseOutlined />, label: '基础数据' },
              { key: '/system/params', icon: <SettingOutlined />, label: '业务参数' },
            ],
          },
        ]
      : []),
  ];

  const selected = loc.pathname.startsWith('/devices') ? '/devices' : loc.pathname;
  const credit = me ? CREDIT_STATE[me.credit?.credit_state ?? 'good'] : undefined;

  const changePassword = async () => {
    const v = await form.validateFields();
    const ok = await act(post('/api/auth/password', { oldPassword: v.oldPassword, newPassword: v.newPassword }), '密码已修改');
    if (ok) {
      setPwdOpen(false);
      form.resetFields();
    }
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={224} breakpoint="lg" collapsedWidth={64} className="app-sider" theme="light">
        <div className="brand" onClick={() => nav('/')}>
          <img src="/favicon.svg" alt="" />
          <div className="brand-text">
            <div className="brand-name">精仪约</div>
            <div className="brand-sub">实验室精密设备预约</div>
          </div>
        </div>
        <Menu mode="inline" selectedKeys={[selected]} items={items} onClick={(e) => nav(e.key)} style={{ border: 'none' }} />
      </Sider>
      <Layout>
        <Header className="app-header">
          <div className="header-left">
            {me?.managedLabs?.length ? (
              <span className="header-hint">负责：{me.managedLabs.map((l) => l.name).join('、')}</span>
            ) : (
              <span className="header-hint">{me?.dept_name}</span>
            )}
          </div>
          <div className="header-right">
            {credit && me?.credit.credit_state !== 'good' && (
              <Tag color={credit.color} bordered={false} style={{ cursor: 'pointer' }} onClick={() => nav('/my/credit')}>
                {credit.label}
              </Tag>
            )}
            <NotificationBell />
            <Dropdown
              menu={{
                items: [
                  { key: 'pwd', icon: <KeyOutlined />, label: '修改密码', onClick: () => setPwdOpen(true) },
                  { type: 'divider' },
                  { key: 'out', icon: <LogoutOutlined />, label: '退出登录', onClick: () => { logout(); nav('/login'); } },
                ],
              }}
            >
              <div className="user-chip">
                <Avatar size={32} style={{ background: '#2f5bea' }}>{me?.name.slice(-2)}</Avatar>
                <div className="user-text">
                  <div className="user-name">{me?.name}</div>
                  <div className="user-role">{me ? ROLE_LABEL[me.role] : ''} · {me?.account}</div>
                </div>
              </div>
            </Dropdown>
          </div>
        </Header>
        <Content className="app-content">
          <Outlet />
        </Content>
      </Layout>
      <Modal title="修改密码" open={pwdOpen} onOk={changePassword} onCancel={() => setPwdOpen(false)} okText="保存" destroyOnClose>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="oldPassword" label="当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label="新密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再输入一次' },
              ({ getFieldValue }) => ({
                validator: (_, v) => (v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('两次输入不一致'))),
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </Layout>
  );
}
