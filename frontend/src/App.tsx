import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { CartDrawer } from "./components/CartDrawer";
import { Footer } from "./components/layout/Footer";
import { MobileBottomNav } from "./components/layout/MobileBottomNav";
import { Navbar } from "./components/Navbar";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Snowfall } from "./components/Snowfall";
import { APP_NAME } from "./config";
import { AuthProvider } from "./context/AuthContext";
import { SocketProvider } from "./context/SocketContext";
import { StorefrontProvider } from "./context/StorefrontContext";
import { ThemeProvider } from "./context/ThemeContext";
import { HomePage } from "./pages/customer/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { CartProvider } from "./stores/cartStore";

// Route-level code splitting keeps the initial storefront bundle fast and lean.
const RestaurantPage = lazy(() =>
  import("./pages/customer/RestaurantPage").then((m) => ({ default: m.RestaurantPage })),
);
const OrdersPage = lazy(() =>
  import("./pages/customer/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const DashboardPage = lazy(() =>
  import("./pages/restaurant/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const RiderPortalPage = lazy(() =>
  import("./pages/rider/RiderPortalPage").then((m) => ({ default: m.RiderPortalPage })),
);
const AdminDashboardPage = lazy(() =>
  import("./pages/admin/AdminDashboardPage").then((m) => ({ default: m.AdminDashboardPage })),
);
const LoginPage = lazy(() =>
  import("./pages/auth/LoginPage").then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import("./pages/auth/RegisterPage").then((m) => ({ default: m.RegisterPage })),
);

function RouteSkeleton() {
  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-8 sm:px-6 lg:px-8" aria-busy="true">
      <div className="skeleton-shimmer h-12 w-64 rounded-lg" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="skeleton-shimmer h-40 rounded-xl" />
        <div className="skeleton-shimmer h-40 rounded-xl" />
        <div className="skeleton-shimmer h-40 rounded-xl" />
      </div>
      <div className="skeleton-shimmer h-64 w-full rounded-xl" />
    </div>
  );
}

export function App() {
  useEffect(() => {
    document.title = `${APP_NAME} — Food Delivery`;
  }, []);

  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <SocketProvider>
            <StorefrontProvider>
              <CartProvider>
                <div className="relative flex min-h-screen flex-col bg-canvas pb-20 text-ink md:pb-0">
                  <Snowfall />
                  <Navbar />
                  <main className="relative z-20 flex-1">
                    <Suspense fallback={<RouteSkeleton />}>
                      <Routes>
                        <Route path="/" element={<HomePage />} />
                        <Route path="/restaurants/:restaurantId" element={<RestaurantPage />} />
                        <Route path="/login" element={<LoginPage />} />
                        <Route path="/register" element={<RegisterPage />} />

                        <Route
                          path="/orders"
                          element={
                            <ProtectedRoute allowedRoles={["CUSTOMER", "ADMIN"]}>
                              <OrdersPage />
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/restaurant"
                          element={
                            <ProtectedRoute allowedRoles={["RESTAURANT", "ADMIN"]}>
                              <DashboardPage />
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/rider"
                          element={
                            <ProtectedRoute allowedRoles={["RIDER", "ADMIN"]}>
                              <RiderPortalPage />
                            </ProtectedRoute>
                          }
                        />
                        <Route
                          path="/admin"
                          element={
                            <ProtectedRoute allowedRoles={["ADMIN"]}>
                              <AdminDashboardPage />
                            </ProtectedRoute>
                          }
                        />

                        <Route path="*" element={<NotFoundPage />} />
                      </Routes>
                    </Suspense>
                  </main>
                  <Footer />
                  <MobileBottomNav />
                  <CartDrawer />
                  <Toaster
                    position="top-right"
                    toastOptions={{
                      className: "border border-subtle bg-surface text-ink shadow-float font-sans",
                    }}
                  />
                </div>
              </CartProvider>
            </StorefrontProvider>
          </SocketProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
