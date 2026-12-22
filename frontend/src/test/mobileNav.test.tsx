import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { MobileBottomNav } from "../components/layout/MobileBottomNav";
import { AuthProvider } from "../context/AuthContext";
import { SocketProvider } from "../context/SocketContext";
import { StorefrontProvider } from "../context/StorefrontContext";
import { CartProvider, useCart } from "../stores/cartStore";

function NavInner() {
  const { addItem, isOpen } = useCart();
  return (
    <>
      <button
        type="button"
        onClick={() =>
          addItem(
            { restaurant_id: "rst_1", name: "Vaibhav Grand", avg_prep_mins: 20 },
            {
              restaurant_id: "rst_1",
              item_id: "itm_1",
              name: "Chicken Biryani",
              description: "",
              price: 345,
              category: "Biryani",
              is_veg: false,
              is_available: true,
            },
          )
        }
      >
        Add Sample
      </button>
      <span data-testid="cart-open-state">{isOpen ? "open" : "closed"}</span>
      <MobileBottomNav />
    </>
  );
}

function NavHarness({ initialRoute = "/" }: { initialRoute?: string }) {
  return (
    <MemoryRouter initialEntries={[initialRoute]}>
      <AuthProvider>
        <SocketProvider>
          <StorefrontProvider>
            <CartProvider>
              <NavInner />
            </CartProvider>
          </StorefrontProvider>
        </SocketProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("MobileBottomNav", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("renders all 5 tabs, live Cart badge, and opens CartDrawer on Cart tap", () => {
    render(<NavHarness />);

    expect(screen.getByText("Food")).toBeInTheDocument();
    expect(screen.getByText("Search")).toBeInTheDocument();
    expect(screen.getByText("Cart")).toBeInTheDocument();
    expect(screen.getByText("Orders")).toBeInTheDocument();
    expect(screen.getByText("Account")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-nav-cart-badge")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add Sample" }));
    expect(screen.getByTestId("mobile-nav-cart-badge")).toHaveTextContent("1");

    expect(screen.getByTestId("cart-open-state")).toHaveTextContent("closed");
    fireEvent.click(screen.getByRole("button", { name: "Open cart (1 items)" }));
    expect(screen.getByTestId("cart-open-state")).toHaveTextContent("open");
  });

  it("hides on operational partner, rider, and admin workspaces", () => {
    const { rerender } = render(<NavHarness initialRoute="/restaurant" />);
    expect(screen.queryByRole("navigation", { name: "Mobile bottom navigation" })).not.toBeInTheDocument();

    rerender(<NavHarness initialRoute="/rider" />);
    expect(screen.queryByRole("navigation", { name: "Mobile bottom navigation" })).not.toBeInTheDocument();

    rerender(<NavHarness initialRoute="/admin" />);
    expect(screen.queryByRole("navigation", { name: "Mobile bottom navigation" })).not.toBeInTheDocument();
  });
});
