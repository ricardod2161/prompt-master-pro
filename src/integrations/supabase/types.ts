export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      access_overrides: {
        Row: {
          created_at: string
          expires_at: string | null
          granted_by: string
          id: string
          is_active: boolean
          notes: string | null
          tier: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string | null
          granted_by: string
          id?: string
          is_active?: boolean
          notes?: string | null
          tier?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          granted_by?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          tier?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_logs: {
        Row: {
          action: string
          category: string
          created_at: string
          description: string | null
          id: string
          metadata: Json | null
          severity: string | null
          unit_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          metadata?: Json | null
          severity?: string | null
          unit_id?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          metadata?: Json | null
          severity?: string | null
          unit_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_logs_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_model_pricing: {
        Row: {
          model: string
          notes: string | null
          price_per_1m_tokens: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          model: string
          notes?: string | null
          price_per_1m_tokens?: number
          updated_at?: string
        }
        Update: {
          model?: string
          notes?: string | null
          price_per_1m_tokens?: number
          updated_at?: string
        }
        Relationships: []
      }
      ai_provider_logs: {
        Row: {
          completion_tokens: number | null
          created_at: string
          credits_debited: number | null
          duration_ms: number | null
          error_message: string | null
          estimated_cost_usd: number | null
          fallback_used: boolean
          function_name: string
          http_status: number | null
          id: string
          metadata: Json | null
          model: string | null
          prompt_tokens: number | null
          provider: string
          status: string
          system_slug: string | null
          total_tokens: number | null
          unit_id: string | null
        }
        ComputedFields: never
        Insert: {
          completion_tokens?: number | null
          created_at?: string
          credits_debited?: number | null
          duration_ms?: number | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          fallback_used?: boolean
          function_name: string
          http_status?: number | null
          id?: string
          metadata?: Json | null
          model?: string | null
          prompt_tokens?: number | null
          provider: string
          status: string
          system_slug?: string | null
          total_tokens?: number | null
          unit_id?: string | null
        }
        Update: {
          completion_tokens?: number | null
          created_at?: string
          credits_debited?: number | null
          duration_ms?: number | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          fallback_used?: boolean
          function_name?: string
          http_status?: number | null
          id?: string
          metadata?: Json | null
          model?: string | null
          prompt_tokens?: number | null
          provider?: string
          status?: string
          system_slug?: string | null
          total_tokens?: number | null
          unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_provider_logs_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_system_transactions: {
        Row: {
          amount: number
          created_at: string
          estimated_cost_usd: number | null
          id: string
          metadata: Json | null
          model: string | null
          response_time_ms: number | null
          system_id: string
          tokens_input: number | null
          tokens_output: number | null
          type: Database["public"]["Enums"]["ai_transaction_type"]
          unit_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          estimated_cost_usd?: number | null
          id?: string
          metadata?: Json | null
          model?: string | null
          response_time_ms?: number | null
          system_id: string
          tokens_input?: number | null
          tokens_output?: number | null
          type: Database["public"]["Enums"]["ai_transaction_type"]
          unit_id?: string | null
          user_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          estimated_cost_usd?: number | null
          id?: string
          metadata?: Json | null
          model?: string | null
          response_time_ms?: number | null
          system_id?: string
          tokens_input?: number | null
          tokens_output?: number | null
          type?: Database["public"]["Enums"]["ai_transaction_type"]
          unit_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_system_transactions_system_id_fkey"
            columns: ["system_id"]
            isOneToOne: false
            referencedRelation: "ai_systems"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_system_wallets: {
        Row: {
          available_credits: number
          daily_limit: number | null
          id: string
          last_reset_at: string
          last_used_at: string | null
          monthly_limit: number | null
          system_id: string
          updated_at: string
          used_credits: number
        }
        ComputedFields: never
        Insert: {
          available_credits?: number
          daily_limit?: number | null
          id?: string
          last_reset_at?: string
          last_used_at?: string | null
          monthly_limit?: number | null
          system_id: string
          updated_at?: string
          used_credits?: number
        }
        Update: {
          available_credits?: number
          daily_limit?: number | null
          id?: string
          last_reset_at?: string
          last_used_at?: string | null
          monthly_limit?: number | null
          system_id?: string
          updated_at?: string
          used_credits?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_system_wallets_system_id_fkey"
            columns: ["system_id"]
            isOneToOne: true
            referencedRelation: "ai_systems"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_systems: {
        Row: {
          api_key_secret_name: string | null
          created_at: string
          default_model: string
          description: string | null
          icon: string | null
          id: string
          name: string
          provider: string
          slug: string
          status: Database["public"]["Enums"]["ai_system_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          api_key_secret_name?: string | null
          created_at?: string
          default_model?: string
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          provider?: string
          slug: string
          status?: Database["public"]["Enums"]["ai_system_status"]
          updated_at?: string
        }
        Update: {
          api_key_secret_name?: string | null
          created_at?: string
          default_model?: string
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          provider?: string
          slug?: string
          status?: Database["public"]["Enums"]["ai_system_status"]
          updated_at?: string
        }
        Relationships: []
      }
      audio_transcription_logs: {
        Row: {
          audio_base64: string | null
          conversation_id: string | null
          created_at: string
          failure_reason: string | null
          file_size: number | null
          id: string
          message_id: string | null
          mimetype: string | null
          phone: string
          retry_count: number | null
          status: string
          transcription_result: string | null
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audio_base64?: string | null
          conversation_id?: string | null
          created_at?: string
          failure_reason?: string | null
          file_size?: number | null
          id?: string
          message_id?: string | null
          mimetype?: string | null
          phone: string
          retry_count?: number | null
          status?: string
          transcription_result?: string | null
          unit_id: string
          updated_at?: string
        }
        Update: {
          audio_base64?: string | null
          conversation_id?: string | null
          created_at?: string
          failure_reason?: string | null
          file_size?: number | null
          id?: string
          message_id?: string | null
          mimetype?: string | null
          phone?: string
          retry_count?: number | null
          status?: string
          transcription_result?: string | null
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audio_transcription_logs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      bill_payments: {
        Row: {
          amount: number
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          customer_name: string | null
          customer_phone: string | null
          id: string
          idempotency_key: string | null
          is_legacy: boolean
          notification_sent_at: string | null
          payment_method: string | null
          session_id: string | null
          split_details: Json | null
          split_type: string | null
          status: string
          table_id: string
          unit_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          idempotency_key?: string | null
          is_legacy?: boolean
          notification_sent_at?: string | null
          payment_method?: string | null
          session_id?: string | null
          split_details?: Json | null
          split_type?: string | null
          status?: string
          table_id: string
          unit_id: string
        }
        Update: {
          amount?: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          idempotency_key?: string | null
          is_legacy?: boolean
          notification_sent_at?: string | null
          payment_method?: string | null
          session_id?: string | null
          split_details?: Json | null
          split_type?: string | null
          status?: string
          table_id?: string
          unit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bill_payments_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bill_payments_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bill_payments_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_movements: {
        Row: {
          order_payment_id: string | null
          amount: number
          cash_register_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          type: Database["public"]["Enums"]["cash_movement_type"]
        }
        ComputedFields: never
        Insert: {
          order_payment_id?: string | null
          amount: number
          cash_register_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          type: Database["public"]["Enums"]["cash_movement_type"]
        }
        Update: {
          order_payment_id?: string | null
          amount?: number
          cash_register_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          type?: Database["public"]["Enums"]["cash_movement_type"]
        }
        Relationships: [
          {
            foreignKeyName: "cash_movements_cash_register_id_fkey"
            columns: ["cash_register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_registers: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          expected_amount: number | null
          final_amount: number | null
          id: string
          initial_amount: number
          notes: string | null
          opened_at: string
          opened_by: string | null
          unit_id: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          expected_amount?: number | null
          final_amount?: number | null
          id?: string
          initial_amount?: number
          notes?: string | null
          opened_at?: string
          opened_by?: string | null
          unit_id: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          expected_amount?: number | null
          final_amount?: number | null
          id?: string
          initial_amount?: number
          notes?: string | null
          opened_at?: string
          opened_by?: string | null
          unit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_registers_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          active: boolean | null
          created_at: string
          description: string | null
          id: string
          name: string
          sort_order: number | null
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          created_at?: string
          description?: string | null
          id?: string
          name: string
          sort_order?: number | null
          unit_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          sort_order?: number | null
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_transactions: {
        Row: {
          amount: number
          created_at: string
          description: string | null
          id: string
          type: string
          unit_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          description?: string | null
          id?: string
          type: string
          unit_id: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string | null
          id?: string
          type?: string
          unit_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_transactions_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_drivers: {
        Row: {
          active: boolean | null
          created_at: string
          id: string
          name: string
          phone: string | null
          unit_id: string
          updated_at: string
          vehicle: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          created_at?: string
          id?: string
          name: string
          phone?: string | null
          unit_id: string
          updated_at?: string
          vehicle?: string | null
        }
        Update: {
          active?: boolean | null
          created_at?: string
          id?: string
          name?: string
          phone?: string | null
          unit_id?: string
          updated_at?: string
          vehicle?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "delivery_drivers_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_orders: {
        Row: {
          address: string
          created_at: string
          delivery_time: string | null
          dispatch_time: string | null
          driver_id: string | null
          id: string
          latitude: number | null
          longitude: number | null
          order_id: string
        }
        ComputedFields: never
        Insert: {
          address: string
          created_at?: string
          delivery_time?: string | null
          dispatch_time?: string | null
          driver_id?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          order_id: string
        }
        Update: {
          address?: string
          created_at?: string
          delivery_time?: string | null
          dispatch_time?: string | null
          driver_id?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_orders_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "delivery_drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          cost_per_unit: number | null
          created_at: string
          current_stock: number
          id: string
          min_stock: number | null
          name: string
          unit_id: string
          unit_measure: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cost_per_unit?: number | null
          created_at?: string
          current_stock?: number
          id?: string
          min_stock?: number | null
          name: string
          unit_id: string
          unit_measure: string
          updated_at?: string
        }
        Update: {
          cost_per_unit?: number | null
          created_at?: string
          current_stock?: number
          id?: string
          min_stock?: number | null
          name?: string
          unit_id?: string
          unit_measure?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_items_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_movements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          inventory_item_id: string
          new_stock: number
          notes: string | null
          previous_stock: number
          quantity: number
          reference_id: string | null
          type: Database["public"]["Enums"]["inventory_movement_type"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          inventory_item_id: string
          new_stock: number
          notes?: string | null
          previous_stock: number
          quantity: number
          reference_id?: string | null
          type: Database["public"]["Enums"]["inventory_movement_type"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          inventory_item_id?: string
          new_stock?: number
          notes?: string | null
          previous_stock?: number
          quantity?: number
          reference_id?: string | null
          type?: Database["public"]["Enums"]["inventory_movement_type"]
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          created_at: string | null
          email: string
          employee_count: string | null
          id: string
          message: string | null
          name: string
          phone: string | null
          restaurant_name: string | null
          source: string | null
          status: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          email: string
          employee_count?: string | null
          id?: string
          message?: string | null
          name: string
          phone?: string | null
          restaurant_name?: string | null
          source?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          email?: string
          employee_count?: string | null
          id?: string
          message?: string | null
          name?: string
          phone?: string | null
          restaurant_name?: string | null
          source?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      marketing_credits: {
        Row: {
          bonus_credits: number
          created_at: string
          id: string
          reset_at: string | null
          total_credits: number
          unit_id: string
          updated_at: string
          used_credits: number
        }
        ComputedFields: never
        Insert: {
          bonus_credits?: number
          created_at?: string
          id?: string
          reset_at?: string | null
          total_credits?: number
          unit_id: string
          updated_at?: string
          used_credits?: number
        }
        Update: {
          bonus_credits?: number
          created_at?: string
          id?: string
          reset_at?: string | null
          total_credits?: number
          unit_id?: string
          updated_at?: string
          used_credits?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketing_credits_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: true
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      marketing_images: {
        Row: {
          campaign_type: string
          created_at: string
          format: string
          id: string
          image_url: string
          prompt_used: string
          style: string | null
          title: string | null
          unit_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_type: string
          created_at?: string
          format: string
          id?: string
          image_url: string
          prompt_used: string
          style?: string | null
          title?: string | null
          unit_id: string
          user_id: string
        }
        Update: {
          campaign_type?: string
          created_at?: string
          format?: string
          id?: string
          image_url?: string
          prompt_used?: string
          style?: string | null
          title?: string | null
          unit_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketing_images_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_outbox: {
        Row: {
          attempts: number
          created_at: string
          id: string
          last_error: string | null
          lease_id: string | null
          locked_at: string | null
          payment_id: string | null
          sent_at: string | null
          session_id: string | null
          status: string
          type: string
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          id?: string
          last_error?: string | null
          lease_id?: string | null
          locked_at?: string | null
          payment_id?: string | null
          sent_at?: string | null
          session_id?: string | null
          status?: string
          type: string
          unit_id: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          id?: string
          last_error?: string | null
          lease_id?: string | null
          locked_at?: string | null
          payment_id?: string | null
          sent_at?: string | null
          session_id?: string | null
          status?: string
          type?: string
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_outbox_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "bill_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_outbox_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          action_url: string | null
          category: string
          created_at: string
          id: string
          message: string
          metadata: Json | null
          read: boolean
          title: string
          type: string
          unit_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action_url?: string | null
          category?: string
          created_at?: string
          id?: string
          message: string
          metadata?: Json | null
          read?: boolean
          title: string
          type?: string
          unit_id?: string | null
          user_id?: string | null
        }
        Update: {
          action_url?: string | null
          category?: string
          created_at?: string
          id?: string
          message?: string
          metadata?: Json | null
          read?: boolean
          title?: string
          type?: string
          unit_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          half_product_ids: string[] | null
          created_at: string
          id: string
          kitchen_status: Database["public"]["Enums"]["kitchen_status"] | null
          notes: string | null
          order_id: string
          product_id: string | null
          product_name: string
          quantity: number
          total_price: number
          unit_price: number
          updated_at: string
          variation_name: string | null
        }
        ComputedFields: never
        Insert: {
          half_product_ids?: string[] | null
          created_at?: string
          id?: string
          kitchen_status?: Database["public"]["Enums"]["kitchen_status"] | null
          notes?: string | null
          order_id: string
          product_id?: string | null
          product_name: string
          quantity?: number
          total_price: number
          unit_price: number
          updated_at?: string
          variation_name?: string | null
        }
        Update: {
          half_product_ids?: string[] | null
          created_at?: string
          id?: string
          kitchen_status?: Database["public"]["Enums"]["kitchen_status"] | null
          notes?: string | null
          order_id?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          total_price?: number
          unit_price?: number
          updated_at?: string
          variation_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      order_payments: {
        Row: {
          refunded_at:string|null
          confirmed_at: string | null
          amount: number
          created_at: string
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          order_id: string
          stripe_session_id: string | null
        }
        ComputedFields: never
        Insert: {
          refunded_at?:string|null
          confirmed_at?: string | null
          amount: number
          created_at?: string
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          order_id: string
          stripe_session_id?: string | null
        }
        Update: {
          refunded_at?:string|null
          confirmed_at?: string | null
          amount?: number
          created_at?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          order_id?: string
          stripe_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          delivery_fee: number
          change_for: number | null
          channel: Database["public"]["Enums"]["order_channel"]
          created_at: string
          customer_name: string | null
          customer_phone: string | null
          id: string
          notes: string | null
          order_number: number
          payment_method: string | null
          session_id: string | null
          status: Database["public"]["Enums"]["order_status"] | null
          table_id: string | null
          total_price: number
          tracking_token: string | null
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          delivery_fee?: number
          change_for?: number | null
          channel: Database["public"]["Enums"]["order_channel"]
          created_at?: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          notes?: string | null
          order_number?: number
          payment_method?: string | null
          session_id?: string | null
          status?: Database["public"]["Enums"]["order_status"] | null
          table_id?: string | null
          total_price?: number
          tracking_token?: string | null
          unit_id: string
          updated_at?: string
        }
        Update: {
          delivery_fee?: number
          change_for?: number | null
          channel?: Database["public"]["Enums"]["order_channel"]
          created_at?: string
          customer_name?: string | null
          customer_phone?: string | null
          id?: string
          notes?: string | null
          order_number?: number
          payment_method?: string | null
          session_id?: string | null
          status?: Database["public"]["Enums"]["order_status"] | null
          table_id?: string | null
          total_price?: number
          tracking_token?: string | null
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "table_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      pix_transactions: {
        Row: {
          amount: number
          confirmed_at: string | null
          customer_name: string | null
          customer_phone: string | null
          expires_at: string
          generated_at: string
          id: string
          metadata: NonNullable<Json>
          order_id: string | null
          pix_code: string
          status: string
          table_id: string | null
          transaction_id: string
          unit_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          confirmed_at?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          expires_at?: string
          generated_at?: string
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          pix_code: string
          status?: string
          table_id?: string | null
          transaction_id: string
          unit_id: string
        }
        Update: {
          amount?: number
          confirmed_at?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          expires_at?: string
          generated_at?: string
          id?: string
          metadata?: NonNullable<Json>
          order_id?: string | null
          pix_code?: string
          status?: string
          table_id?: string | null
          transaction_id?: string
          unit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pix_transactions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pix_transactions_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pix_transactions_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      product_addons: {
        Row: {
          available: boolean | null
          created_at: string
          id: string
          name: string
          price: number
          product_id: string
        }
        ComputedFields: never
        Insert: {
          available?: boolean | null
          created_at?: string
          id?: string
          name: string
          price?: number
          product_id: string
        }
        Update: {
          available?: boolean | null
          created_at?: string
          id?: string
          name?: string
          price?: number
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_addons_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_ingredients: {
        Row: {
          created_at: string
          id: string
          inventory_item_id: string
          product_id: string
          quantity: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          inventory_item_id: string
          product_id: string
          quantity: number
        }
        Update: {
          created_at?: string
          id?: string
          inventory_item_id?: string
          product_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_ingredients_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_ingredients_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variations: {
        Row: {
          available: boolean
          created_at: string
          delivery_price: number | null
          id: string
          name: string
          price: number
          product_id: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          available?: boolean
          created_at?: string
          delivery_price?: number | null
          id?: string
          name: string
          price: number
          product_id: string
          sort_order?: number
        }
        Update: {
          available?: boolean
          created_at?: string
          delivery_price?: number | null
          id?: string
          name?: string
          price?: number
          product_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_variations_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          available: boolean | null
          category_id: string | null
          created_at: string
          delivery_price: number | null
          description: string | null
          id: string
          image_url: string | null
          is_variable_price: boolean
          max_price: number | null
          min_price: number | null
          name: string
          preparation_time: number | null
          price: number
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          available?: boolean | null
          category_id?: string | null
          created_at?: string
          delivery_price?: number | null
          description?: string | null
          id?: string
          image_url?: string | null
          is_variable_price?: boolean
          max_price?: number | null
          min_price?: number | null
          name: string
          preparation_time?: number | null
          price?: number
          unit_id: string
          updated_at?: string
        }
        Update: {
          available?: boolean | null
          category_id?: string | null
          created_at?: string
          delivery_price?: number | null
          description?: string | null
          id?: string
          image_url?: string | null
          is_variable_price?: boolean
          max_price?: number | null
          min_price?: number | null
          name?: string
          preparation_time?: number | null
          price?: number
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          full_name: string | null
          id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      prompt_history: {
        Row: {
          created_at: string
          form_data: Json | null
          id: string
          prompt_text: string
          unit_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          form_data?: Json | null
          id?: string
          prompt_text: string
          unit_id: string
        }
        Update: {
          created_at?: string
          form_data?: Json | null
          id?: string
          prompt_text?: string
          unit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "prompt_history_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      public_request_log: {
        Row: {
          bucket: string
          created_at: string
          id: string
          key: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          created_at?: string
          id?: string
          key: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: string
          key?: string
        }
        Relationships: []
      }
      stripe_webhook_events: {
        Row: {
          amount_total: number | null
          attempts: number
          created_at: string
          currency: string | null
          event_id: string
          event_type: string
          id: string
          last_error: string | null
          lease_id: string | null
          locked_at: string | null
          order_id: string | null
          payload: NonNullable<Json>
          processed_at: string
          session_id: string | null
          status: string
          unit_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_total?: number | null
          attempts?: number
          created_at?: string
          currency?: string | null
          event_id: string
          event_type: string
          id?: string
          last_error?: string | null
          lease_id?: string | null
          locked_at?: string | null
          order_id?: string | null
          payload?: NonNullable<Json>
          processed_at?: string
          session_id?: string | null
          status?: string
          unit_id?: string | null
        }
        Update: {
          amount_total?: number | null
          attempts?: number
          created_at?: string
          currency?: string | null
          event_id?: string
          event_type?: string
          id?: string
          last_error?: string | null
          lease_id?: string | null
          locked_at?: string | null
          order_id?: string | null
          payload?: NonNullable<Json>
          processed_at?: string
          session_id?: string | null
          status?: string
          unit_id?: string | null
        }
        Relationships: []
      }
      table_sessions: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          is_legacy_unscoped: boolean
          opened_at: string
          opened_by: string | null
          status: string
          table_id: string
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          is_legacy_unscoped?: boolean
          opened_at?: string
          opened_by?: string | null
          status?: string
          table_id: string
          unit_id: string
          updated_at?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          is_legacy_unscoped?: boolean
          opened_at?: string
          opened_by?: string | null
          status?: string
          table_id?: string
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "table_sessions_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "tables"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "table_sessions_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      tables: {
        Row: {
          capacity: number | null
          created_at: string
          id: string
          number: number
          occupied_at: string | null
          public_token: string
          qr_code: string | null
          status: Database["public"]["Enums"]["table_status"] | null
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          capacity?: number | null
          created_at?: string
          id?: string
          number: number
          occupied_at?: string | null
          public_token?: string
          qr_code?: string | null
          status?: Database["public"]["Enums"]["table_status"] | null
          unit_id: string
          updated_at?: string
        }
        Update: {
          capacity?: number | null
          created_at?: string
          id?: string
          number?: number
          occupied_at?: string | null
          public_token?: string
          qr_code?: string | null
          status?: Database["public"]["Enums"]["table_status"] | null
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tables_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      unit_settings: {
        Row: {
          pizza_half_price_rule: string
          accent_color: string | null
          auto_notify_enabled: boolean | null
          auto_print_enabled: boolean | null
          counter_ordering_enabled: boolean | null
          created_at: string | null
          currency: string | null
          dark_mode_enabled: boolean | null
          default_preparation_time: number | null
          delivery_enabled: boolean | null
          delivery_fee: number | null
          error_color: string | null
          id: string
          min_delivery_order: number | null
          opening_hours: Json | null
          payment_methods: Json | null
          pix_key: string | null
          pix_merchant_city: string | null
          pix_merchant_name: string | null
          primary_color: string | null
          service_fee_percentage: number | null
          sidebar_color: string | null
          success_color: string | null
          table_ordering_enabled: boolean | null
          timezone: string | null
          unit_id: string
          updated_at: string | null
          warning_color: string | null
          whatsapp_ordering_enabled: boolean | null
        }
        ComputedFields: never
        Insert: {
          pizza_half_price_rule?: string
          accent_color?: string | null
          auto_notify_enabled?: boolean | null
          auto_print_enabled?: boolean | null
          counter_ordering_enabled?: boolean | null
          created_at?: string | null
          currency?: string | null
          dark_mode_enabled?: boolean | null
          default_preparation_time?: number | null
          delivery_enabled?: boolean | null
          delivery_fee?: number | null
          error_color?: string | null
          id?: string
          min_delivery_order?: number | null
          opening_hours?: Json | null
          payment_methods?: Json | null
          pix_key?: string | null
          pix_merchant_city?: string | null
          pix_merchant_name?: string | null
          primary_color?: string | null
          service_fee_percentage?: number | null
          sidebar_color?: string | null
          success_color?: string | null
          table_ordering_enabled?: boolean | null
          timezone?: string | null
          unit_id: string
          updated_at?: string | null
          warning_color?: string | null
          whatsapp_ordering_enabled?: boolean | null
        }
        Update: {
          pizza_half_price_rule?: string
          accent_color?: string | null
          auto_notify_enabled?: boolean | null
          auto_print_enabled?: boolean | null
          counter_ordering_enabled?: boolean | null
          created_at?: string | null
          currency?: string | null
          dark_mode_enabled?: boolean | null
          default_preparation_time?: number | null
          delivery_enabled?: boolean | null
          delivery_fee?: number | null
          error_color?: string | null
          id?: string
          min_delivery_order?: number | null
          opening_hours?: Json | null
          payment_methods?: Json | null
          pix_key?: string | null
          pix_merchant_city?: string | null
          pix_merchant_name?: string | null
          primary_color?: string | null
          service_fee_percentage?: number | null
          sidebar_color?: string | null
          success_color?: string | null
          table_ordering_enabled?: boolean | null
          timezone?: string | null
          unit_id?: string
          updated_at?: string | null
          warning_color?: string | null
          whatsapp_ordering_enabled?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "unit_settings_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: true
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          address: string | null
          cnpj: string | null
          created_at: string
          id: string
          logo_url: string | null
          name: string
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          cnpj?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          cnpj?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_units: {
        Row: {
          created_at: string
          id: string
          is_default: boolean | null
          unit_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_default?: boolean | null
          unit_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_default?: boolean | null
          unit_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_units_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversations: {
        Row: {
          created_at: string
          customer_name: string | null
          id: string
          is_bot_active: boolean | null
          last_message: string | null
          last_message_at: string | null
          phone: string
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_name?: string | null
          id?: string
          is_bot_active?: boolean | null
          last_message?: string | null
          last_message_at?: string | null
          phone: string
          unit_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_name?: string | null
          id?: string
          is_bot_active?: boolean | null
          last_message?: string | null
          last_message_at?: string | null
          phone?: string
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversations_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_instance_credentials: {
        Row: {
          created_at: string
          instance_name: string
          instance_token: string
          unit_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          instance_name: string
          instance_token: string
          unit_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          instance_name?: string
          instance_token?: string
          unit_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_instance_credentials_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: true
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          media_caption: string | null
          media_duration: number | null
          media_type: string | null
          media_url: string | null
          message_id: string | null
          role: string
          status: string | null
          transcription: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          media_caption?: string | null
          media_duration?: number | null
          media_type?: string | null
          media_url?: string | null
          message_id?: string | null
          role: string
          status?: string | null
          transcription?: string | null
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          media_caption?: string | null
          media_duration?: number | null
          media_type?: string | null
          media_url?: string | null
          message_id?: string | null
          role?: string
          status?: string | null
          transcription?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_settings: {
        Row: {
          api_token: string | null
          api_url: string | null
          bot_auto_enabled_at: string | null
          bot_enabled: boolean | null
          connected_at: string | null
          connected_phone: string | null
          connection_event_at: string | null
          connection_status: string
          created_at: string
          elevenlabs_api_key: string | null
          id: string
          instance_name: string | null
          last_qr_at: string | null
          legacy_config: Json | null
          provisioning_mode: string
          settings_password: string | null
          system_prompt: string | null
          tts_mode: string
          tts_voice_id: string
          unit_id: string
          updated_at: string
          webhook_configured_at: string | null
          webhook_secret: string
          welcome_message: string | null
        }
        ComputedFields: never
        Insert: {
          api_token?: string | null
          api_url?: string | null
          bot_auto_enabled_at?: string | null
          bot_enabled?: boolean | null
          connected_at?: string | null
          connected_phone?: string | null
          connection_event_at?: string | null
          connection_status?: string
          created_at?: string
          elevenlabs_api_key?: string | null
          id?: string
          instance_name?: string | null
          last_qr_at?: string | null
          legacy_config?: Json | null
          provisioning_mode?: string
          settings_password?: string | null
          system_prompt?: string | null
          tts_mode?: string
          tts_voice_id?: string
          unit_id: string
          updated_at?: string
          webhook_configured_at?: string | null
          webhook_secret?: string
          welcome_message?: string | null
        }
        Update: {
          api_token?: string | null
          api_url?: string | null
          bot_auto_enabled_at?: string | null
          bot_enabled?: boolean | null
          connected_at?: string | null
          connected_phone?: string | null
          connection_event_at?: string | null
          connection_status?: string
          created_at?: string
          elevenlabs_api_key?: string | null
          id?: string
          instance_name?: string | null
          last_qr_at?: string | null
          legacy_config?: Json | null
          provisioning_mode?: string
          settings_password?: string | null
          system_prompt?: string | null
          tts_mode?: string
          tts_voice_id?: string
          unit_id?: string
          updated_at?: string
          webhook_configured_at?: string | null
          webhook_secret?: string
          welcome_message?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_settings_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: true
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_typing_status: {
        Row: {
          conversation_id: string
          expires_at: string | null
          id: string
          is_recording: boolean | null
          is_typing: boolean | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          expires_at?: string | null
          id?: string
          is_recording?: boolean | null
          is_typing?: boolean | null
          updated_at?: string | null
        }
        Update: {
          conversation_id?: string
          expires_at?: string | null
          id?: string
          is_recording?: boolean | null
          is_typing?: boolean | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_typing_status_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: true
            referencedRelation: "whatsapp_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      whatsapp_settings_public: {
        Row: {
          bot_enabled: boolean | null
          created_at: string | null
          id: string | null
          instance_name: string | null
          system_prompt: string | null
          unit_id: string | null
          updated_at: string | null
          welcome_message: string | null
        }
        ComputedFields: never
        Insert: {
          bot_enabled?: boolean | null
          created_at?: string | null
          id?: string | null
          instance_name?: string | null
          system_prompt?: string | null
          unit_id?: string | null
          updated_at?: string | null
          welcome_message?: string | null
        }
        Update: {
          bot_enabled?: boolean | null
          created_at?: string | null
          id?: string | null
          instance_name?: string | null
          system_prompt?: string | null
          unit_id?: string | null
          updated_at?: string | null
          welcome_message?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_settings_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: true
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      table_checkout_summary: { Args: { _table_id: string }; Returns: Json }
      receive_table_payment: {
        Args: { _table_id: string; _session_id: string; _expected_cents: number; _amount_cents: number; _method: string; _request_id: string }
        Returns: Json
      }
      add_inventory_movement: {
        Args: {
          _created_by?: string
          _item_id: string
          _notes?: string
          _quantity: number
          _type: Database["public"]["Enums"]["inventory_movement_type"]
        }
        Returns: undefined
      }
      add_marketing_credits: {
        Args: {
          _amount: number
          _description?: string
          _unit_id: string
          _user_id: string
        }
        Returns: undefined
      }
      ai_credit_adjust: {
        Args: { _amount: number; _reason?: string; _system_slug: string }
        Returns: Json
      }
      ai_debit_credits: {
        Args: {
          _amount: number
          _cost_usd?: number
          _metadata?: Json
          _model?: string
          _response_ms?: number
          _system_slug: string
          _tokens_in?: number
          _tokens_out?: number
          _unit_id?: string
          _user_id?: string
        }
        Returns: Json
      }
      ai_system_set_status: {
        Args: {
          _status: Database["public"]["Enums"]["ai_system_status"]
          _system_slug: string
        }
        Returns: undefined
      }
      ai_system_update_limits: {
        Args: { _daily?: number; _monthly?: number; _system_slug: string }
        Returns: undefined
      }
      audit_table_session_integrity: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      claim_bill_payment_receipt: {
        Args: { _payment_id: string; _table_token?: string }
        Returns: Json
      }
      complete_bill_payment_receipt: {
        Args: {
          _error?: string
          _lease: string
          _outbox_id: string
          _success: boolean
        }
        Returns: boolean
      }
      consume_marketing_credit: {
        Args: { _unit_id: string; _user_id: string }
        Returns: boolean
      }
      create_admin_log: {
        Args: {
          _action: string
          _category?: string
          _description?: string
          _metadata?: Json
          _severity?: string
          _unit_id?: string
          _user_id?: string
        }
        Returns: string
      }
      create_bill_payment_secure: {
        Args: {
          _amount: number
          _customer_name: string
          _customer_phone: string
          _idempotency_key: string
          _payment_method: string
          _split_details: Json
          _split_type: string
          _table_token: string
        }
        Returns: Json
      }
      create_notification: {
        Args: {
          _action_url?: string
          _category?: string
          _message: string
          _metadata?: Json
          _title: string
          _type?: string
          _unit_id?: string
          _user_id?: string
        }
        Returns: string
      }
      create_public_table_order: {
        Args: {
          _change_for?: number
          _customer_name?: string
          _customer_phone?: string
          _items: Json
          _payment_method?: string
          _table_token: string
        }
        Returns: Json
      }
      create_unit_with_owner: {
        Args: {
          _address?: string
          _cnpj?: string
          _name: string
          _phone?: string
        }
        Returns: string
      }
      decide_bill_payment: {
        Args: { _approve: boolean; _payment_id: string }
        Returns: Json
      }
      delete_order_cascade: { Args: { _order_id: string }; Returns: undefined }
      expire_pending_pix_transactions: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      force_close_table_session: {
        Args: { _reason: string; _table_id: string }
        Returns: Json
      }
      get_default_unit: { Args: { _user_id: string }; Returns: string }
      get_or_open_table_session: {
        Args: { _opened_by?: string; _table_id: string }
        Returns: string
      }
      get_user_units: {
        Args: { _user_id: string }
        Returns: {
          address: string
          id: string
          is_default: boolean
          name: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_unit_access: {
        Args: { _unit_id: string; _user_id: string }
        Returns: boolean
      }
      hit_rate_limit: {
        Args: {
          _bucket: string
          _key: string
          _limit: number
          _window_seconds: number
        }
        Returns: boolean
      }
      is_developer: { Args: { _user_id: string }; Returns: boolean }
      is_valid_order_access: { Args: { order_id: string }; Returns: boolean }
      normalize_free_tables_with_open_session: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      open_table_session: { Args: { _table_id: string }; Returns: string }
      qa_cleanup_run: { Args: { _run_id: string }; Returns: Json }
      qa_link_staff: { Args: { _user_id: string }; Returns: Json }
      qa_reset_rate_limits: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      qa_unlink_staff: { Args: { _user_id: string }; Returns: Json }
      release_table: { Args: { _table_id: string }; Returns: Json }
      reset_order_counter: { Args: { _unit_id: string }; Returns: undefined }
      reset_unit_data: { Args: { _unit_id: string }; Returns: undefined }
      rotate_table_public_token: {
        Args: { _table_id: string }
        Returns: string
      }
      set_table_status: {
        Args: {
          _status: Database["public"]["Enums"]["table_status"]
          _table_id: string
        }
        Returns: Json
      }
      stripe_apply_payment: {
        Args: {
          _amount: number
          _currency: string
          _event_id: string
          _lease?: string
          _order_id: string
          _session_id: string
          _unit_id: string
        }
        Returns: Json
      }
      stripe_claim_event: {
        Args: { _event_id: string; _event_type: string }
        Returns: Json
      }
      stripe_fail_event: {
        Args: { _event_id: string; _lease?: string; _reason: string }
        Returns: boolean
      }
      stripe_finish_event: {
        Args: { _event_id: string; _lease?: string; _reason?: string }
        Returns: boolean
      }
    }
    Enums: {
      ai_system_status: "active" | "blocked" | "suspended"
      ai_transaction_type:
        | "debit"
        | "credit"
        | "refund"
        | "monthly_reset"
        | "admin_adjust"
      app_role:
        | "admin"
        | "manager"
        | "cashier"
        | "kitchen"
        | "waiter"
        | "developer"
      cash_movement_type:
        | "opening"
        | "sale"
        | "withdrawal"
        | "deposit"
        | "closing"
      inventory_movement_type:
        | "purchase"
        | "sale"
        | "adjustment"
        | "waste"
        | "transfer"
      kitchen_status: "pending" | "preparing" | "ready"
      order_channel: "whatsapp" | "table" | "counter" | "delivery"
      order_status:
        | "pending"
        | "preparing"
        | "ready"
        | "delivered"
        | "cancelled"
        | "completed"
      payment_method: "cash" | "credit" | "debit" | "pix" | "voucher"
      table_status: "free" | "occupied" | "pending_order"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      ai_system_status: ["active", "blocked", "suspended"],
      ai_transaction_type: [
        "debit",
        "credit",
        "refund",
        "monthly_reset",
        "admin_adjust",
      ],
      app_role: [
        "admin",
        "manager",
        "cashier",
        "kitchen",
        "waiter",
        "developer",
      ],
      cash_movement_type: [
        "opening",
        "sale",
        "withdrawal",
        "deposit",
        "closing",
      ],
      inventory_movement_type: [
        "purchase",
        "sale",
        "adjustment",
        "waste",
        "transfer",
      ],
      kitchen_status: ["pending", "preparing", "ready"],
      order_channel: ["whatsapp", "table", "counter", "delivery"],
      order_status: [
        "pending",
        "preparing",
        "ready",
        "delivered",
        "cancelled",
        "completed",
      ],
      payment_method: ["cash", "credit", "debit", "pix", "voucher"],
      table_status: ["free", "occupied", "pending_order"],
    },
  },
} as const
