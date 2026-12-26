import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth';
import './styles.css';
import PointerMotion from './components/PointerMotion';
import './spectrum.css';
import './surfaces.css';

const theme = {
  token: {
    colorPrimary: '#007668',
    colorInfo: '#007668',
    colorSuccess: '#23745b',
    colorWarning: '#a36b1f',
    colorError: '#ba4842',
    borderRadius: 9,
    colorBgLayout: '#f2f6fb',
    colorBorder: '#d5e1ed',
    colorBorderSecondary: '#e3ebf2',
    colorTextBase: '#152a40',
    colorTextSecondary: '#50647b',
    controlHeight: 40,
    fontFamily: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: 15,
  },
  components: {
    Layout: { siderBg: '#09283b', headerBg: '#ffffff', headerHeight: 76, headerPadding: '0 32px' },
    Menu: { itemBorderRadius: 10, itemMarginInline: 16, itemHeight: 43, darkItemBg: '#09283b', darkSubMenuItemBg: '#09283b', darkItemColor: '#cfdfed', darkGroupTitleColor: '#8fb3c6', darkItemSelectedBg: '#e7eddf', darkItemSelectedColor: '#163f32', darkItemHoverBg: '#13455c' },
    Card: { headerFontSize: 18, headerHeight: 62, paddingLG: 24 },
    Table: { headerBg: '#eef5fa', headerColor: '#415c70', rowHoverBg: '#f0f9fa', cellPaddingBlock: 17 },
    Tabs: { horizontalItemGutter: 30, titleFontSize: 16 },
    Button: { primaryShadow: 'none', defaultShadow: 'none', fontWeight: 500 },
    Segmented: { trackBg: '#f0f3ed', itemSelectedBg: '#ffffff' },
  },
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN} theme={theme}>
      <AntApp>
        <PointerMotion />
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
