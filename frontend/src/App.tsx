import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { CartDrawer } from "./components/CartDrawer";
import { Navbar } from "./components/Navbar";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { APP_NAME } from "./config";
import { AuthProvider } from "./context/AuthContext";
import { SocketProvider } from "./context/SocketContext";
import { AdminDashboardPage } from "./pages/admin/AdminDashboardPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { HomePage } from "./pages/customer/HomePage";
import { OrdersPage } from "./pages/customer/OrdersPage";
import { RestaurantPage } from "./pages/customer/RestaurantPage";
import { DashboardPage } from "./pages/restaurant/DashboardPage";
import { RiderPortalPage } from "./pages/rider/RiderPortalPage";
import { CartProvider } from "./stores/cartStore";

export function App() {
  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <CartProvider>
            <div className="min-h-screen bg-canvas text-ink">
              <Navbar />
              <main>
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

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </main>
              <CartDrawer />
            </div>
          </CartProvider>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
