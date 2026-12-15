import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { ToastProvider, ToastViewport } from './components/ui/index.js';
import { router } from './router.js';
import { StudioProvider, studioQueryClient } from './studio/StudioContext.js';
import { ThemeProvider } from './theme/ThemeContext.js';

export function App() {
  return (
    <QueryClientProvider client={studioQueryClient}>
      <ThemeProvider>
        <ToastProvider>
          <StudioProvider>
            <RouterProvider router={router} />
            <ToastViewport />
          </StudioProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
