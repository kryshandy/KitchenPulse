import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { ToastProvider } from './components/ui/ToastProvider';

export function App() {
  return (
    <ToastProvider>
      <div className="min-h-screen bg-background text-foreground">
        <Outlet />
      </div>
    </ToastProvider>
  );
}