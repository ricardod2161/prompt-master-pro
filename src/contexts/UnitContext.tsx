import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./AuthContext";

interface Unit {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  cnpj: string | null;
  logo_url?: string | null;
}

interface UnitContextType {
  units: Unit[];
  selectedUnit: Unit | null;
  setSelectedUnit: (unit: Unit | null) => void;
  loading: boolean;
  refetchUnits: () => Promise<void>;
}

const UnitContext = createContext<UnitContextType | undefined>(undefined);

export function UnitProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, checkSubscription } = useAuth();
  const queryClient = useQueryClient();
  const [selectedUnit, setSelectedUnitState] = useState<Unit | null>(null);
  const [restoreAttempted, setRestoreAttempted] = useState(false);

  const { data: units = [], isLoading } = useQuery({
    queryKey: ['units', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("units")
        .select("*")
        .order("name");

      if (error) {
        console.error("Error fetching units:", error);
        throw error;
      }
      return (data || []) as Unit[];
    },
    enabled: !!user,
    staleTime: 5 * 60 * 1000, // 5 min — units rarely change
  });

  // Restore selected unit from localStorage when units load.
  // Only mark the restore as attempted once the units query has
  // settled for a logged-in user, so consumers can keep showing a
  // loading state instead of bouncing to the unit picker on refresh.
  useEffect(() => {
    if (!user || isLoading) return;
    if (!selectedUnit) {
      const savedUnitId = localStorage.getItem("selectedUnitId");
      if (savedUnitId) {
        const savedUnit = units.find((u) => u.id === savedUnitId);
        if (savedUnit) {
          setSelectedUnitState(savedUnit);
        }
      }
    }
    setRestoreAttempted(true);
  }, [user, isLoading, units, selectedUnit]);

  // Keep selected unit in sync with fresh data (e.g. after logo update)
  useEffect(() => {
    if (!selectedUnit) return;
    const fresh = units.find((u) => u.id === selectedUnit.id);
    if (fresh && JSON.stringify(fresh) !== JSON.stringify(selectedUnit)) {
      setSelectedUnitState(fresh);
    }
  }, [units, selectedUnit]);

  // Clear units and any private cache when user logs out.
  // Guarded by authLoading: on a fresh page load `user` is briefly
  // null while the session is being restored — clearing here would
  // wipe the persisted unit id before it can be restored.
  useEffect(() => {
    if (!authLoading && !user) {
      setSelectedUnitState(null);
      setRestoreAttempted(false);
      localStorage.removeItem("selectedUnitId");
      queryClient.clear();
    }
  }, [authLoading, user, queryClient]);

  const setSelectedUnit = (unit: Unit | null) => {
    setSelectedUnitState(unit);
    if (unit) {
      localStorage.setItem("selectedUnitId", unit.id);
    } else {
      localStorage.removeItem("selectedUnitId");
    }
    if (user) {
      void checkSubscription();
    }
  };

  const refetchUnits = async () => {
    await queryClient.invalidateQueries({ queryKey: ['units', user?.id] });
  };

  // While auth or the units query are loading — or while a persisted
  // unit is still being restored — report loading so layouts don't
  // redirect to the unit picker (or flash "no units found") on refresh.
  const loading = authLoading || isLoading || (!!user && !restoreAttempted);

  return (
    <UnitContext.Provider
      value={{
        units,
        selectedUnit,
        setSelectedUnit,
        loading,
        refetchUnits,
      }}
    >
      {children}
    </UnitContext.Provider>
  );
}

export function useUnit() {
  const context = useContext(UnitContext);
  if (context === undefined) {
    throw new Error("useUnit must be used within a UnitProvider");
  }
  return context;
}
