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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      ai_recommendations: {
        Row: {
          accepted: boolean | null
          created_at: string | null
          id: string
          payload: Json | null
          reason: string | null
          type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted?: boolean | null
          created_at?: string | null
          id?: string
          payload?: Json | null
          reason?: string | null
          type?: string | null
          user_id: string
        }
        Update: {
          accepted?: boolean | null
          created_at?: string | null
          id?: string
          payload?: Json | null
          reason?: string | null
          type?: string | null
          user_id?: string
        }
        Relationships: []
      }
      brands: {
        Row: {
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
        }
        Update: {
          id?: string
          name?: string
        }
        Relationships: []
      }
      closet_items: {
        Row: {
          brand_id: string | null
          category: string
          colors: string[] | null
          created_at: string | null
          embedding: string | null
          favorite: boolean | null
          formality: number | null
          id: string
          image_path: string | null
          image_url: string | null
          last_worn_at: string | null
          material: string | null
          name: string | null
          original_url: string | null
          pattern: string | null
          purchase_date: string | null
          purchase_place: string | null
          purchase_price: number | null
          rating: number | null
          resale_estimate: number | null
          season: string[] | null
          size: string | null
          temp_max: number | null
          temp_min: number | null
          user_id: string
          wear_count: number | null
        }
        ComputedFields: never
        Insert: {
          brand_id?: string | null
          category: string
          colors?: string[] | null
          created_at?: string | null
          embedding?: string | null
          favorite?: boolean | null
          formality?: number | null
          id?: string
          image_path?: string | null
          image_url?: string | null
          last_worn_at?: string | null
          material?: string | null
          name?: string | null
          original_url?: string | null
          pattern?: string | null
          purchase_date?: string | null
          purchase_place?: string | null
          purchase_price?: number | null
          rating?: number | null
          resale_estimate?: number | null
          season?: string[] | null
          size?: string | null
          temp_max?: number | null
          temp_min?: number | null
          user_id: string
          wear_count?: number | null
        }
        Update: {
          brand_id?: string | null
          category?: string
          colors?: string[] | null
          created_at?: string | null
          embedding?: string | null
          favorite?: boolean | null
          formality?: number | null
          id?: string
          image_path?: string | null
          image_url?: string | null
          last_worn_at?: string | null
          material?: string | null
          name?: string | null
          original_url?: string | null
          pattern?: string | null
          purchase_date?: string | null
          purchase_place?: string | null
          purchase_price?: number | null
          rating?: number | null
          resale_estimate?: number | null
          season?: string[] | null
          size?: string | null
          temp_max?: number | null
          temp_min?: number | null
          user_id?: string
          wear_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "closet_items_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
        ]
      }
      friend_links: {
        Row: {
          accepted_at: string | null
          addressee_id: string | null
          created_at: string | null
          expires_at: string
          id: string
          invite_code: string
          requester_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          addressee_id?: string | null
          created_at?: string | null
          expires_at?: string
          id?: string
          invite_code: string
          requester_id: string
          status?: string
        }
        Update: {
          accepted_at?: string | null
          addressee_id?: string | null
          created_at?: string | null
          expires_at?: string
          id?: string
          invite_code?: string
          requester_id?: string
          status?: string
        }
        Relationships: []
      }
      item_tags: {
        Row: {
          confidence: number | null
          id: string
          item_id: string
          source: string | null
          tag: string
        }
        ComputedFields: never
        Insert: {
          confidence?: number | null
          id?: string
          item_id: string
          source?: string | null
          tag: string
        }
        Update: {
          confidence?: number | null
          id?: string
          item_id?: string
          source?: string | null
          tag?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_tags_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "closet_items"
            referencedColumns: ["id"]
          },
        ]
      }
      outfit_items: {
        Row: {
          item_id: string
          outfit_id: string
          role: string | null
        }
        ComputedFields: never
        Insert: {
          item_id: string
          outfit_id: string
          role?: string | null
        }
        Update: {
          item_id?: string
          outfit_id?: string
          role?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "outfit_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "closet_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outfit_items_outfit_id_fkey"
            columns: ["outfit_id"]
            isOneToOne: false
            referencedRelation: "outfits"
            referencedColumns: ["id"]
          },
        ]
      }
      outfits: {
        Row: {
          ai_generated: boolean | null
          created_at: string | null
          id: string
          name: string | null
          reason: string | null
          scene: string | null
          score: number | null
          user_id: string
          weather: string | null
        }
        ComputedFields: never
        Insert: {
          ai_generated?: boolean | null
          created_at?: string | null
          id?: string
          name?: string | null
          reason?: string | null
          scene?: string | null
          score?: number | null
          user_id: string
          weather?: string | null
        }
        Update: {
          ai_generated?: boolean | null
          created_at?: string | null
          id?: string
          name?: string | null
          reason?: string | null
          scene?: string | null
          score?: number | null
          user_id?: string
          weather?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string | null
          display_name: string | null
          gender: string | null
          height_cm: number | null
          personal_color: string | null
          skeleton_type: string | null
          style_prefs: Json | null
          user_id: string
          weight_kg: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          display_name?: string | null
          gender?: string | null
          height_cm?: number | null
          personal_color?: string | null
          skeleton_type?: string | null
          style_prefs?: Json | null
          user_id: string
          weight_kg?: number | null
        }
        Update: {
          created_at?: string | null
          display_name?: string | null
          gender?: string | null
          height_cm?: number | null
          personal_color?: string | null
          skeleton_type?: string | null
          style_prefs?: Json | null
          user_id?: string
          weight_kg?: number | null
        }
        Relationships: []
      }
      try_ons: {
        Row: {
          created_at: string | null
          id: string
          item_id: string | null
          label: string | null
          outfit_id: string | null
          result_url: string
          source_kind: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          item_id?: string | null
          label?: string | null
          outfit_id?: string | null
          result_url: string
          source_kind?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          item_id?: string | null
          label?: string | null
          outfit_id?: string | null
          result_url?: string
          source_kind?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "try_ons_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "closet_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "try_ons_outfit_id_fkey"
            columns: ["outfit_id"]
            isOneToOne: false
            referencedRelation: "outfits"
            referencedColumns: ["id"]
          },
        ]
      }
      wear_logs: {
        Row: {
          created_at: string | null
          event: string | null
          id: string
          location: string | null
          outfit_id: string | null
          temp: number | null
          user_id: string
          weather: string | null
          worn_on: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          event?: string | null
          id?: string
          location?: string | null
          outfit_id?: string | null
          temp?: number | null
          user_id: string
          weather?: string | null
          worn_on?: string
        }
        Update: {
          created_at?: string | null
          event?: string | null
          id?: string
          location?: string | null
          outfit_id?: string | null
          temp?: number | null
          user_id?: string
          weather?: string | null
          worn_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "wear_logs_outfit_id_fkey"
            columns: ["outfit_id"]
            isOneToOne: false
            referencedRelation: "outfits"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      shared_items: {
        Row: {
          category: string | null
          colors: string[] | null
          created_at: string | null
          favorite: boolean | null
          id: string | null
          image_path: string | null
          image_url: string | null
          last_worn_at: string | null
          name: string | null
          season: string[] | null
          size: string | null
          user_id: string | null
          wear_count: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      shared_outfit_items: {
        Row: {
          item_id: string | null
          outfit_id: string | null
          role: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      shared_outfits: {
        Row: {
          created_at: string | null
          id: string | null
          name: string | null
          scene: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      shared_partners: {
        Row: {
          accepted_at: string | null
          display_name: string | null
          link_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      shared_profiles: {
        Row: {
          display_name: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      shared_wear_logs: {
        Row: {
          id: string | null
          item_id: string | null
          outfit_id: string | null
          temp: number | null
          user_id: string | null
          weather: string | null
          worn_on: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      accept_invite: { Args: { code: string }; Returns: string }
      accept_invite_for: {
        Args: { p_code: string; p_user_id: string }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
