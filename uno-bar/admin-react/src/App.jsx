import { Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Messages from "./pages/Messages";
import Orders from "./pages/Orders";
import Products from "./pages/Products";
import Activities from "./pages/Activities";
import Tables from "./pages/Tables";
import Reservations from "./pages/Reservations";
import Members from "./pages/Members";
import WineStorage from "./pages/WineStorage";
import Layout from "./pages/Layout";
import { getAdminUser } from "./utils/cloud";

function Protected({ children }) {
  return getAdminUser() ? children : <Navigate to="/login" />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Protected><Layout /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="messages" element={<Messages />} />
        <Route path="orders" element={<Orders />} />
        <Route path="products" element={<Products />} />
        <Route path="activities" element={<Activities />} />
        <Route path="tables" element={<Tables />} />
        <Route path="reservations" element={<Reservations />} />
        <Route path="members" element={<Members />} />
        <Route path="wine-storage" element={<WineStorage />} />
      </Route>
    </Routes>
  );
}
