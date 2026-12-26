import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth';
import './styles.css';
import PointerMotion from './components/PointerMotion';

const theme = {
  token: {
    colorPrimary: '#176451',
    colorInfo: '#176451',
    colorSuccess: '#23745b',
    colorWarning: '#a36b1f',
    colorError: '#ba4842',
    borderRadius: 6,
    colorBgLayout: '#f4f5f0',
    colorBorder: '#d9dfd8',
    colorBorderSecondary: '#e7ebe4',
    colorTextBase: '#202e29',
    colorTextSecondary: '#53655e',
    controlHeight: 40,
    fontFamily: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: 15,
  },
  components: {
    Layout: { siderBg: '#123e32', headerBg: '#ffffff', headerHeight: 76, headerPadding: '0 32px' },
    Menu: { itemBorderRadius: 5, itemMarginInline: 16, itemHeight: 43, darkItemBg: '#123e32', darkSubMenuItemBg: '#123e32', darkItemColor: '#c1d2c9', darkGroupTitleColor: '#829f90', darkItemSelectedBg: '#e7eddf', darkItemSelectedColor: '#163f32', darkItemHoverBg: '#204d3f' },
    Card: { headerFontSize: 18, headerHeight: 62, paddingLG: 24 },
    Table: { headerBg: '#f2f5ef', headerColor: '#627167', rowHoverBg: '#f7f9f4', cellPaddingBlock: 17 },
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
