
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "agents": {
                  Row: {
                    "allowed_models": (string)[],"autonomy": string,"builtin_key": string | null,"company_id": string | null,"created_at": string,"created_by": string | null,"decided_at": string | null,"decided_by": string | null,"default_model": string | null,"department": string,"description": string,"enabled_roles": (Database["public"]['Enums']["company_role"])[],"id": string,"input_fields": NonNullable<Json>,"instructions": string,"kind": string,"memory_scope": string,"name": string,"output_format": string,"publication": string,"source_conversation_id": string | null,"team_id": string | null,"tools": (string)[],"updated_at": string,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_models"?: (string)[],"autonomy"?: string,"builtin_key"?: string | null,"company_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_at"?: string | null,"decided_by"?: string | null,"default_model"?: string | null,"department"?: string,"description"?: string,"enabled_roles"?: (Database["public"]['Enums']["company_role"])[],"id"?: string,"input_fields"?: NonNullable<Json>,"instructions": string,"kind": string,"memory_scope"?: string,"name": string,"output_format"?: string,"publication"?: string,"source_conversation_id"?: string | null,"team_id"?: string | null,"tools"?: (string)[],"updated_at"?: string,"visibility"?: string
                  }
                  Update: {
                    "allowed_models"?: (string)[],"autonomy"?: string,"builtin_key"?: string | null,"company_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_at"?: string | null,"decided_by"?: string | null,"default_model"?: string | null,"department"?: string,"description"?: string,"enabled_roles"?: (Database["public"]['Enums']["company_role"])[],"id"?: string,"input_fields"?: NonNullable<Json>,"instructions"?: string,"kind"?: string,"memory_scope"?: string,"name"?: string,"output_format"?: string,"publication"?: string,"source_conversation_id"?: string | null,"team_id"?: string | null,"tools"?: (string)[],"updated_at"?: string,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agents_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agents_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agents_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agents_source_conversation_id_fkey"
      columns: ["source_conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agents_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_models": {
                  Row: {
                    "api_model_id": string,"cached_input_credits_per_mtok": number,"cached_input_usd_per_mtok": number,"context_window": number,"created_at": string,"default_allowed": boolean,"id": string,"input_credits_per_mtok": number,"input_usd_per_mtok": number,"is_enabled": boolean,"kind": string,"label": string,"max_output_tokens": number,"output_credits_per_mtok": number,"output_usd_per_mtok": number,"provider": Database["public"]['Enums']["ai_provider"],"sort_order": number,"strengths": (string)[],"supports_images": boolean,"tier": Database["public"]['Enums']["model_tier"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "api_model_id": string,"cached_input_credits_per_mtok"?: number,"cached_input_usd_per_mtok"?: number,"context_window": number,"created_at"?: string,"default_allowed"?: boolean,"id": string,"input_credits_per_mtok"?: number,"input_usd_per_mtok"?: number,"is_enabled"?: boolean,"kind"?: string,"label": string,"max_output_tokens": number,"output_credits_per_mtok"?: number,"output_usd_per_mtok"?: number,"provider": Database["public"]['Enums']["ai_provider"],"sort_order"?: number,"strengths"?: (string)[],"supports_images"?: boolean,"tier": Database["public"]['Enums']["model_tier"],"updated_at"?: string
                  }
                  Update: {
                    "api_model_id"?: string,"cached_input_credits_per_mtok"?: number,"cached_input_usd_per_mtok"?: number,"context_window"?: number,"created_at"?: string,"default_allowed"?: boolean,"id"?: string,"input_credits_per_mtok"?: number,"input_usd_per_mtok"?: number,"is_enabled"?: boolean,"kind"?: string,"label"?: string,"max_output_tokens"?: number,"output_credits_per_mtok"?: number,"output_usd_per_mtok"?: number,"provider"?: Database["public"]['Enums']["ai_provider"],"sort_order"?: number,"strengths"?: (string)[],"supports_images"?: boolean,"tier"?: Database["public"]['Enums']["model_tier"],"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"app_favorites": {
                  Row: {
                    "agent_id": string,"company_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_id": string,"company_id": string,"created_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "agent_id"?: string,"company_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "app_favorites_agent_id_fkey"
      columns: ["agent_id"]
isOneToOne: false
      referencedRelation: "agents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "app_favorites_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "app_favorites_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"company_id": string | null,"created_at": string,"id": number,"metadata": NonNullable<Json>,"scope": string,"target_id": string | null,"target_type": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"company_id"?: string | null,"created_at"?: string,"id"?: never,"metadata"?: NonNullable<Json>,"scope": string,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"company_id"?: string | null,"created_at"?: string,"id"?: never,"metadata"?: NonNullable<Json>,"scope"?: string,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_log_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"chat_plugin_actions": {
                  Row: {
                    "capability": string,"company_id": string,"connection_id": string,"conversation_id": string | null,"created_at": string,"decided_at": string | null,"error": string | null,"expires_at": string,"id": string,"input": NonNullable<Json>,"meeting_id": string | null,"message_id": string | null,"provider": string,"requester_id": string,"result": Json | null,"spans": NonNullable<Json>,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capability": string,"company_id": string,"connection_id": string,"conversation_id"?: string | null,"created_at"?: string,"decided_at"?: string | null,"error"?: string | null,"expires_at"?: string,"id"?: string,"input": NonNullable<Json>,"meeting_id"?: string | null,"message_id"?: string | null,"provider": string,"requester_id": string,"result"?: Json | null,"spans"?: NonNullable<Json>,"status"?: string
                  }
                  Update: {
                    "capability"?: string,"company_id"?: string,"connection_id"?: string,"conversation_id"?: string | null,"created_at"?: string,"decided_at"?: string | null,"error"?: string | null,"expires_at"?: string,"id"?: string,"input"?: NonNullable<Json>,"meeting_id"?: string | null,"message_id"?: string | null,"provider"?: string,"requester_id"?: string,"result"?: Json | null,"spans"?: NonNullable<Json>,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chat_plugin_actions_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_plugin_actions_connection_id_fkey"
      columns: ["connection_id"]
isOneToOne: false
      referencedRelation: "integration_connections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_plugin_actions_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_plugin_actions_meeting_id_fkey"
      columns: ["meeting_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_plugin_actions_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_plugin_actions_requester_id_fkey"
      columns: ["requester_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"client_access_requests": {
                  Row: {
                    "client_id": string,"company_id": string,"created_at": string,"decided_at": string | null,"decided_by": string | null,"duration_days": number | null,"expires_at": string | null,"id": string,"reason": string | null,"requester_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"company_id": string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"duration_days"?: number | null,"expires_at"?: string | null,"id"?: string,"reason"?: string | null,"requester_id"?: string,"status"?: string
                  }
                  Update: {
                    "client_id"?: string,"company_id"?: string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"duration_days"?: number | null,"expires_at"?: string | null,"id"?: string,"reason"?: string | null,"requester_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_access_requests_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "client_access_requests_company_id_requester_id_fkey"
      columns: ["company_id","requester_id"]
isOneToOne: false
      referencedRelation: "company_members"
      referencedColumns: ["company_id","user_id"]
    },{
      foreignKeyName: "client_access_requests_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_access_requests_requester_id_fkey"
      columns: ["requester_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"client_assignments": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"client_id": string,"company_id": string,"expires_at": string | null,"reason": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"client_id": string,"company_id": string,"expires_at"?: string | null,"reason"?: string | null,"user_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"client_id"?: string,"company_id"?: string,"expires_at"?: string | null,"reason"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_assignments_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_assignments_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "client_assignments_company_id_user_id_fkey"
      columns: ["company_id","user_id"]
isOneToOne: false
      referencedRelation: "company_members"
      referencedColumns: ["company_id","user_id"]
    },{
      foreignKeyName: "client_assignments_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"client_summaries": {
                  Row: {
                    "client_id": string,"company_id": string,"content": string,"created_at": string,"fingerprint": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"company_id": string,"content": string,"created_at"?: string,"fingerprint": string,"user_id"?: string
                  }
                  Update: {
                    "client_id"?: string,"company_id"?: string,"content"?: string,"created_at"?: string,"fingerprint"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_summaries_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_summaries_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_summaries_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"clients": {
                  Row: {
                    "archived_at": string | null,"company_id": string,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"name": string,"sector": string | null,"updated_at": string,"visibility": Database["public"]['Enums']["client_visibility"]
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"company_id": string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"name": string,"sector"?: string | null,"updated_at"?: string,"visibility"?: Database["public"]['Enums']["client_visibility"]
                  }
                  Update: {
                    "archived_at"?: string | null,"company_id"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"name"?: string,"sector"?: string | null,"updated_at"?: string,"visibility"?: Database["public"]['Enums']["client_visibility"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "clients_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"companies": {
                  Row: {
                    "created_at": string,"created_by": string | null,"default_locale": string,"deletion_due_at": string | null,"deletion_requested_at": string | null,"deletion_requested_by": string | null,"description": string | null,"id": string,"industry": string | null,"is_demo": boolean,"name": string,"onboarding_completed_at": string | null,"plan_id": string | null,"size_range": string | null,"status": Database["public"]['Enums']["company_status"],"updated_at": string,"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"default_locale"?: string,"deletion_due_at"?: string | null,"deletion_requested_at"?: string | null,"deletion_requested_by"?: string | null,"description"?: string | null,"id"?: string,"industry"?: string | null,"is_demo"?: boolean,"name": string,"onboarding_completed_at"?: string | null,"plan_id"?: string | null,"size_range"?: string | null,"status"?: Database["public"]['Enums']["company_status"],"updated_at"?: string,"website"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"default_locale"?: string,"deletion_due_at"?: string | null,"deletion_requested_at"?: string | null,"deletion_requested_by"?: string | null,"description"?: string | null,"id"?: string,"industry"?: string | null,"is_demo"?: boolean,"name"?: string,"onboarding_completed_at"?: string | null,"plan_id"?: string | null,"size_range"?: string | null,"status"?: Database["public"]['Enums']["company_status"],"updated_at"?: string,"website"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "companies_deletion_requested_by_fkey"
      columns: ["deletion_requested_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "companies_plan_id_fkey"
      columns: ["plan_id"]
isOneToOne: false
      referencedRelation: "plans"
      referencedColumns: ["id"]
    }
                  ]
                },"company_agent_settings": {
                  Row: {
                    "agent_id": string,"autonomy": NonNullable<Json>,"company_id": string,"credit_budget": number | null,"default_model": string | null,"enabled": boolean,"enabled_roles": (Database["public"]['Enums']["company_role"])[],"instructions_addition": string,"memory_scope": string | null,"tone": string,"updated_at": string,"updated_by": string | null,"variants": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_id": string,"autonomy"?: NonNullable<Json>,"company_id": string,"credit_budget"?: number | null,"default_model"?: string | null,"enabled"?: boolean,"enabled_roles"?: (Database["public"]['Enums']["company_role"])[],"instructions_addition"?: string,"memory_scope"?: string | null,"tone"?: string,"updated_at"?: string,"updated_by"?: string | null,"variants"?: NonNullable<Json>
                  }
                  Update: {
                    "agent_id"?: string,"autonomy"?: NonNullable<Json>,"company_id"?: string,"credit_budget"?: number | null,"default_model"?: string | null,"enabled"?: boolean,"enabled_roles"?: (Database["public"]['Enums']["company_role"])[],"instructions_addition"?: string,"memory_scope"?: string | null,"tone"?: string,"updated_at"?: string,"updated_by"?: string | null,"variants"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_agent_settings_agent_id_fkey"
      columns: ["agent_id"]
isOneToOne: false
      referencedRelation: "agents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_agent_settings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_agent_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"company_ai_settings": {
                  Row: {
                    "auto_client_memory": boolean,"auto_enabled": boolean,"company_id": string,"default_model_id": string | null,"default_user_monthly_credits": number | null,"dictation_enabled": boolean,"image_generation_enabled": boolean,"model_fallback_enabled": boolean,"updated_at": string,"updated_by": string | null,"web_search_enabled": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_client_memory"?: boolean,"auto_enabled"?: boolean,"company_id": string,"default_model_id"?: string | null,"default_user_monthly_credits"?: number | null,"dictation_enabled"?: boolean,"image_generation_enabled"?: boolean,"model_fallback_enabled"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"web_search_enabled"?: boolean
                  }
                  Update: {
                    "auto_client_memory"?: boolean,"auto_enabled"?: boolean,"company_id"?: string,"default_model_id"?: string | null,"default_user_monthly_credits"?: number | null,"dictation_enabled"?: boolean,"image_generation_enabled"?: boolean,"model_fallback_enabled"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"web_search_enabled"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_ai_settings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: true
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_ai_settings_default_model_id_fkey"
      columns: ["default_model_id"]
isOneToOne: false
      referencedRelation: "ai_models"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_ai_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"company_allowed_models": {
                  Row: {
                    "company_id": string,"model_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"model_id": string
                  }
                  Update: {
                    "company_id"?: string,"model_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_allowed_models_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_allowed_models_model_id_fkey"
      columns: ["model_id"]
isOneToOne: false
      referencedRelation: "ai_models"
      referencedColumns: ["id"]
    }
                  ]
                },"company_hide_settings": {
                  Row: {
                    "auto_categories": (string)[],"company_id": string,"default_modes": (string)[],"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_categories"?: (string)[],"company_id": string,"default_modes"?: (string)[],"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "auto_categories"?: (string)[],"company_id"?: string,"default_modes"?: (string)[],"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_hide_settings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: true
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_hide_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"company_integration_settings": {
                  Row: {
                    "company_id": string,"disabled_providers": (string)[],"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"disabled_providers"?: (string)[],"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "company_id"?: string,"disabled_providers"?: (string)[],"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_integration_settings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: true
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"company_members": {
                  Row: {
                    "admin_scopes": (string)[],"company_id": string,"deactivated_at": string | null,"expertise": (string)[],"job_title": string | null,"joined_at": string,"role": Database["public"]['Enums']["company_role"],"status": Database["public"]['Enums']["member_status"],"team_id": string | null,"updated_at": string,"user_id": string,"who_can_help_opt_out": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_scopes"?: (string)[],"company_id": string,"deactivated_at"?: string | null,"expertise"?: (string)[],"job_title"?: string | null,"joined_at"?: string,"role"?: Database["public"]['Enums']["company_role"],"status"?: Database["public"]['Enums']["member_status"],"team_id"?: string | null,"updated_at"?: string,"user_id": string,"who_can_help_opt_out"?: boolean
                  }
                  Update: {
                    "admin_scopes"?: (string)[],"company_id"?: string,"deactivated_at"?: string | null,"expertise"?: (string)[],"job_title"?: string | null,"joined_at"?: string,"role"?: Database["public"]['Enums']["company_role"],"status"?: Database["public"]['Enums']["member_status"],"team_id"?: string | null,"updated_at"?: string,"user_id"?: string,"who_can_help_opt_out"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "company_members_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "company_members_team_id_company_id_fkey"
      columns: ["team_id","company_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "company_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_attachments": {
                  Row: {
                    "bucket": string,"company_id": string,"conversation_id": string,"created_at": string,"extracted_text": string | null,"filename": string,"generated": boolean,"id": string,"kind": string,"masked_text": string | null,"media": Json | null,"message_id": string | null,"mime_type": string,"size_bytes": number,"storage_path": string,"text_truncated": boolean,"uploaded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket"?: string,"company_id"?: string,"conversation_id": string,"created_at"?: string,"extracted_text"?: string | null,"filename": string,"generated"?: boolean,"id"?: string,"kind": string,"masked_text"?: string | null,"media"?: Json | null,"message_id"?: string | null,"mime_type": string,"size_bytes": number,"storage_path": string,"text_truncated"?: boolean,"uploaded_by"?: string | null
                  }
                  Update: {
                    "bucket"?: string,"company_id"?: string,"conversation_id"?: string,"created_at"?: string,"extracted_text"?: string | null,"filename"?: string,"generated"?: boolean,"id"?: string,"kind"?: string,"masked_text"?: string | null,"media"?: Json | null,"message_id"?: string | null,"mime_type"?: string,"size_bytes"?: number,"storage_path"?: string,"text_truncated"?: boolean,"uploaded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_attachments_conversation_id_company_id_fkey"
      columns: ["conversation_id","company_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "conversation_attachments_message_id_conversation_id_fkey"
      columns: ["message_id","conversation_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id","conversation_id"]
    },{
      foreignKeyName: "conversation_attachments_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_participants": {
                  Row: {
                    "added_by": string | null,"archived_at": string | null,"company_id": string,"conversation_id": string,"joined_at": string,"pinned_at": string | null,"role": string,"user_id": string,"visible_from_seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"archived_at"?: string | null,"company_id": string,"conversation_id": string,"joined_at"?: string,"pinned_at"?: string | null,"role"?: string,"user_id": string,"visible_from_seq"?: number
                  }
                  Update: {
                    "added_by"?: string | null,"archived_at"?: string | null,"company_id"?: string,"conversation_id"?: string,"joined_at"?: string,"pinned_at"?: string | null,"role"?: string,"user_id"?: string,"visible_from_seq"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_participants_added_by_fkey"
      columns: ["added_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_participants_company_id_user_id_fkey"
      columns: ["company_id","user_id"]
isOneToOne: false
      referencedRelation: "company_members"
      referencedColumns: ["company_id","user_id"]
    },{
      foreignKeyName: "conversation_participants_conversation_id_company_id_fkey"
      columns: ["conversation_id","company_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "conversation_participants_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_summaries": {
                  Row: {
                    "company_id": string,"content": string,"conversation_id": string,"created_at": string,"from_seq": number,"message_count": number,"model_id": string | null,"through_seq": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"content": string,"conversation_id": string,"created_at"?: string,"from_seq": number,"message_count": number,"model_id"?: string | null,"through_seq": number,"updated_at"?: string
                  }
                  Update: {
                    "company_id"?: string,"content"?: string,"conversation_id"?: string,"created_at"?: string,"from_seq"?: number,"message_count"?: number,"model_id"?: string | null,"through_seq"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_summaries_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_summaries_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: true
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversations": {
                  Row: {
                    "agent_autonomy": string | null,"agent_id": string | null,"client_id": string | null,"company_id": string,"created_at": string,"feed_memory": boolean,"forked_from": string | null,"id": string,"is_group": boolean,"last_message_at": string | null,"last_seq": number,"meeting_id": string | null,"model_choice": string,"owner_id": string,"received_from": string | null,"title": string | null,"title_auto": boolean,"transferred_at": string | null,"transferred_to": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_autonomy"?: string | null,"agent_id"?: string | null,"client_id"?: string | null,"company_id": string,"created_at"?: string,"feed_memory"?: boolean,"forked_from"?: string | null,"id"?: string,"is_group"?: boolean,"last_message_at"?: string | null,"last_seq"?: number,"meeting_id"?: string | null,"model_choice"?: string,"owner_id"?: string,"received_from"?: string | null,"title"?: string | null,"title_auto"?: boolean,"transferred_at"?: string | null,"transferred_to"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "agent_autonomy"?: string | null,"agent_id"?: string | null,"client_id"?: string | null,"company_id"?: string,"created_at"?: string,"feed_memory"?: boolean,"forked_from"?: string | null,"id"?: string,"is_group"?: boolean,"last_message_at"?: string | null,"last_seq"?: number,"meeting_id"?: string | null,"model_choice"?: string,"owner_id"?: string,"received_from"?: string | null,"title"?: string | null,"title_auto"?: boolean,"transferred_at"?: string | null,"transferred_to"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversations_agent_id_fkey"
      columns: ["agent_id"]
isOneToOne: false
      referencedRelation: "agents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "conversations_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_meeting_id_fkey"
      columns: ["meeting_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_received_from_fkey"
      columns: ["received_from"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_transferred_to_fkey"
      columns: ["transferred_to"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"credit_grants": {
                  Row: {
                    "company_id": string,"created_at": string,"credits": number,"granted_by": string | null,"id": string,"note": string | null,"period_start": string,"pool": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"credits": number,"granted_by"?: string | null,"id"?: string,"note"?: string | null,"period_start": string,"pool"?: string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"credits"?: number,"granted_by"?: string | null,"id"?: string,"note"?: string | null,"period_start"?: string,"pool"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "credit_grants_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "credit_grants_granted_by_fkey"
      columns: ["granted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"data_exports": {
                  Row: {
                    "company_id": string,"created_at": string,"error_code": string | null,"expires_at": string | null,"files": NonNullable<Json>,"finished_at": string | null,"id": string,"kind": string,"size_bytes": number | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"error_code"?: string | null,"expires_at"?: string | null,"files"?: NonNullable<Json>,"finished_at"?: string | null,"id"?: string,"kind": string,"size_bytes"?: number | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"error_code"?: string | null,"expires_at"?: string | null,"files"?: NonNullable<Json>,"finished_at"?: string | null,"id"?: string,"kind"?: string,"size_bytes"?: number | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "data_exports_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "data_exports_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"document_chunks": {
                  Row: {
                    "char_end": number,"char_start": number,"chunk_index": number,"company_id": string,"content": string,"created_at": string,"document_id": string,"embedding": string | null,"embedding_model": string | null,"id": string,"page": number | null,"space_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "char_end": number,"char_start": number,"chunk_index": number,"company_id"?: string,"content": string,"created_at"?: string,"document_id": string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"page"?: number | null,"space_id": string
                  }
                  Update: {
                    "char_end"?: number,"char_start"?: number,"chunk_index"?: number,"company_id"?: string,"content"?: string,"created_at"?: string,"document_id"?: string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"page"?: number | null,"space_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_chunks_document_id_space_id_fkey"
      columns: ["document_id","space_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["id","space_id"]
    }
                  ]
                },"documents": {
                  Row: {
                    "chunk_count": number | null,"company_id": string,"created_at": string,"error_code": string | null,"extracted_text": string | null,"filename": string,"id": string,"mime_type": string,"page_count": number | null,"processing_attempts": number,"processing_started_at": string | null,"size_bytes": number,"space_id": string,"status": string,"storage_path": string,"text_truncated": boolean,"updated_at": string,"uploaded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "chunk_count"?: number | null,"company_id"?: string,"created_at"?: string,"error_code"?: string | null,"extracted_text"?: string | null,"filename": string,"id"?: string,"mime_type": string,"page_count"?: number | null,"processing_attempts"?: number,"processing_started_at"?: string | null,"size_bytes": number,"space_id": string,"status"?: string,"storage_path": string,"text_truncated"?: boolean,"updated_at"?: string,"uploaded_by"?: string | null
                  }
                  Update: {
                    "chunk_count"?: number | null,"company_id"?: string,"created_at"?: string,"error_code"?: string | null,"extracted_text"?: string | null,"filename"?: string,"id"?: string,"mime_type"?: string,"page_count"?: number | null,"processing_attempts"?: number,"processing_started_at"?: string | null,"size_bytes"?: number,"space_id"?: string,"status"?: string,"storage_path"?: string,"text_truncated"?: boolean,"updated_at"?: string,"uploaded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "documents_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "documents_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"handovers": {
                  Row: {
                    "ai_generated": boolean,"client_id": string | null,"company_id": string,"conversation_id": string | null,"created_at": string,"edited_at": string | null,"from_user": string | null,"id": string,"kind": string,"sections": NonNullable<Json>,"to_user": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_generated"?: boolean,"client_id"?: string | null,"company_id": string,"conversation_id"?: string | null,"created_at"?: string,"edited_at"?: string | null,"from_user"?: string | null,"id"?: string,"kind": string,"sections"?: NonNullable<Json>,"to_user": string
                  }
                  Update: {
                    "ai_generated"?: boolean,"client_id"?: string | null,"company_id"?: string,"conversation_id"?: string | null,"created_at"?: string,"edited_at"?: string | null,"from_user"?: string | null,"id"?: string,"kind"?: string,"sections"?: NonNullable<Json>,"to_user"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "handovers_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "handovers_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "handovers_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "handovers_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "handovers_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"hide_mappings": {
                  Row: {
                    "category": string,"company_id": string,"conversation_id": string,"created_at": string,"id": string,"placeholder": string,"value_ciphertext": string,"value_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"company_id": string,"conversation_id": string,"created_at"?: string,"id"?: string,"placeholder": string,"value_ciphertext": string,"value_hash": string
                  }
                  Update: {
                    "category"?: string,"company_id"?: string,"conversation_id"?: string,"created_at"?: string,"id"?: string,"placeholder"?: string,"value_ciphertext"?: string,"value_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "hide_mappings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "hide_mappings_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_connections": {
                  Row: {
                    "account_id": string | null,"account_label": string | null,"apps": (string)[],"company_id": string,"created_at": string,"granted_scopes": (string)[],"id": string,"last_error": string | null,"last_used_at": string | null,"owner_id": string,"provider": string,"revoked_at": string | null,"scope": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"account_label"?: string | null,"apps"?: (string)[],"company_id": string,"created_at"?: string,"granted_scopes"?: (string)[],"id"?: string,"last_error"?: string | null,"last_used_at"?: string | null,"owner_id": string,"provider": string,"revoked_at"?: string | null,"scope": string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "account_id"?: string | null,"account_label"?: string | null,"apps"?: (string)[],"company_id"?: string,"created_at"?: string,"granted_scopes"?: (string)[],"id"?: string,"last_error"?: string | null,"last_used_at"?: string | null,"owner_id"?: string,"provider"?: string,"revoked_at"?: string | null,"scope"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_connections_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integration_connections_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_oauth_states": {
                  Row: {
                    "apps": (string)[],"code_verifier": string,"company_id": string,"created_at": string,"provider": string,"scope": string,"state": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "apps"?: (string)[],"code_verifier": string,"company_id": string,"created_at"?: string,"provider": string,"scope": string,"state": string,"user_id": string
                  }
                  Update: {
                    "apps"?: (string)[],"code_verifier"?: string,"company_id"?: string,"created_at"?: string,"provider"?: string,"scope"?: string,"state"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_oauth_states_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integration_oauth_states_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_provider_apps": {
                  Row: {
                    "check_result": string | null,"checked_at": string | null,"client_id": string,"client_secret": string,"created_at": string,"provider": string,"secret_updated_at": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "check_result"?: string | null,"checked_at"?: string | null,"client_id": string,"client_secret": string,"created_at"?: string,"provider": string,"secret_updated_at"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "check_result"?: string | null,"checked_at"?: string | null,"client_id"?: string,"client_secret"?: string,"created_at"?: string,"provider"?: string,"secret_updated_at"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_provider_apps_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_requests": {
                  Row: {
                    "company_id": string,"created_at": string,"decided_at": string | null,"decided_by": string | null,"id": string,"provider": string,"requested_by": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: string,"provider": string,"requested_by": string,"status"?: string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: string,"provider"?: string,"requested_by"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_requests_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integration_requests_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "integration_requests_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_tokens": {
                  Row: {
                    "access_token": string,"connection_id": string,"expires_at": string | null,"refresh_lease_until": string | null,"refresh_token": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token": string,"connection_id": string,"expires_at"?: string | null,"refresh_lease_until"?: string | null,"refresh_token"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "access_token"?: string,"connection_id"?: string,"expires_at"?: string | null,"refresh_lease_until"?: string | null,"refresh_token"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_tokens_connection_id_fkey"
      columns: ["connection_id"]
isOneToOne: true
      referencedRelation: "integration_connections"
      referencedColumns: ["id"]
    }
                  ]
                },"invitations": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"admin_scopes": (string)[],"company_id": string,"created_at": string,"email": string,"expertise": (string)[],"expires_at": string,"id": string,"invited_by": string | null,"job_title": string | null,"revoked_at": string | null,"role": Database["public"]['Enums']["company_role"],"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"admin_scopes"?: (string)[],"company_id": string,"created_at"?: string,"email": string,"expertise"?: (string)[],"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"job_title"?: string | null,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["company_role"],"token_hash": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"admin_scopes"?: (string)[],"company_id"?: string,"created_at"?: string,"email"?: string,"expertise"?: (string)[],"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"job_title"?: string | null,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["company_role"],"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invitations_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invitations_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"knowledge_import_items": {
                  Row: {
                    "category": string,"company_id": string,"content": string,"content_hash": string,"created_at": string,"id": string,"import_id": string,"level": string,"saved_entry_id": string | null,"saved_personal_id": string | null,"saved_space_id": string | null,"sensitive": boolean,"source_date": string | null,"status": string,"target_hint": string | null,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"company_id": string,"content": string,"content_hash": string,"created_at"?: string,"id"?: string,"import_id": string,"level": string,"saved_entry_id"?: string | null,"saved_personal_id"?: string | null,"saved_space_id"?: string | null,"sensitive"?: boolean,"source_date"?: string | null,"status"?: string,"target_hint"?: string | null,"title": string,"user_id"?: string
                  }
                  Update: {
                    "category"?: string,"company_id"?: string,"content"?: string,"content_hash"?: string,"created_at"?: string,"id"?: string,"import_id"?: string,"level"?: string,"saved_entry_id"?: string | null,"saved_personal_id"?: string | null,"saved_space_id"?: string | null,"sensitive"?: boolean,"source_date"?: string | null,"status"?: string,"target_hint"?: string | null,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "knowledge_import_items_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_import_items_import_id_fkey"
      columns: ["import_id"]
isOneToOne: false
      referencedRelation: "knowledge_imports"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_import_items_saved_entry_id_fkey"
      columns: ["saved_entry_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_import_items_saved_personal_id_fkey"
      columns: ["saved_personal_id"]
isOneToOne: false
      referencedRelation: "personal_memory"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_import_items_saved_space_id_fkey"
      columns: ["saved_space_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_import_items_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"knowledge_imports": {
                  Row: {
                    "analyzed": number,"company_id": string,"created_at": string,"duplicates": number,"excluded_private": number,"failed": number,"file_name": string,"fingerprint": string,"finished_at": string | null,"found": number,"id": string,"processed_refs": (string)[],"proposed": number,"saved": number,"selected": number,"source": string,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analyzed"?: number,"company_id": string,"created_at"?: string,"duplicates"?: number,"excluded_private"?: number,"failed"?: number,"file_name": string,"fingerprint": string,"finished_at"?: string | null,"found"?: number,"id"?: string,"processed_refs"?: (string)[],"proposed"?: number,"saved"?: number,"selected"?: number,"source": string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "analyzed"?: number,"company_id"?: string,"created_at"?: string,"duplicates"?: number,"excluded_private"?: number,"failed"?: number,"file_name"?: string,"fingerprint"?: string,"finished_at"?: string | null,"found"?: number,"id"?: string,"processed_refs"?: (string)[],"proposed"?: number,"saved"?: number,"selected"?: number,"source"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "knowledge_imports_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "knowledge_imports_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meeting_actions": {
                  Row: {
                    "action": string,"company_id": string,"created_at": string,"done_at": string | null,"done_by": string | null,"due": string | null,"id": string,"key": string,"meeting_id": string,"owner_id": string | null,"owner_label": string | null,"position": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"company_id": string,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"due"?: string | null,"id"?: string,"key": string,"meeting_id": string,"owner_id"?: string | null,"owner_label"?: string | null,"position": number,"updated_at"?: string
                  }
                  Update: {
                    "action"?: string,"company_id"?: string,"created_at"?: string,"done_at"?: string | null,"done_by"?: string | null,"due"?: string | null,"id"?: string,"key"?: string,"meeting_id"?: string,"owner_id"?: string | null,"owner_label"?: string | null,"position"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meeting_actions_done_by_fkey"
      columns: ["done_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meeting_actions_meeting_id_company_id_fkey"
      columns: ["meeting_id","company_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "meeting_actions_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meeting_outputs": {
                  Row: {
                    "company_id": string,"content": NonNullable<Json>,"created_at": string,"edited": boolean,"id": string,"kind": string,"meeting_id": string,"meeting_ids": (string)[],"model": string | null,"simulated": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"content": NonNullable<Json>,"created_at"?: string,"edited"?: boolean,"id"?: string,"kind": string,"meeting_id": string,"meeting_ids": (string)[],"model"?: string | null,"simulated"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "company_id"?: string,"content"?: NonNullable<Json>,"created_at"?: string,"edited"?: boolean,"id"?: string,"kind"?: string,"meeting_id"?: string,"meeting_ids"?: (string)[],"model"?: string | null,"simulated"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meeting_outputs_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meeting_outputs_meeting_id_fkey"
      columns: ["meeting_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meeting_outputs_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meeting_parts": {
                  Row: {
                    "attempts": number,"claimed_at": string | null,"company_id": string,"created_at": string,"duration_ms": number,"error_code": string | null,"id": string,"meeting_id": string,"mime_type": string,"seq": number,"size_bytes": number,"storage_path": string,"transcribed_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"claimed_at"?: string | null,"company_id": string,"created_at"?: string,"duration_ms": number,"error_code"?: string | null,"id"?: string,"meeting_id": string,"mime_type": string,"seq": number,"size_bytes": number,"storage_path": string,"transcribed_at"?: string | null
                  }
                  Update: {
                    "attempts"?: number,"claimed_at"?: string | null,"company_id"?: string,"created_at"?: string,"duration_ms"?: number,"error_code"?: string | null,"id"?: string,"meeting_id"?: string,"mime_type"?: string,"seq"?: number,"size_bytes"?: number,"storage_path"?: string,"transcribed_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "meeting_parts_meeting_id_company_id_fkey"
      columns: ["meeting_id","company_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"meeting_segments": {
                  Row: {
                    "approximate": boolean,"company_id": string,"content": string,"created_at": string,"end_ms": number | null,"id": string,"idx": number,"meeting_id": string,"part_seq": number,"speaker": string | null,"start_ms": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approximate"?: boolean,"company_id": string,"content": string,"created_at"?: string,"end_ms"?: number | null,"id"?: string,"idx": number,"meeting_id": string,"part_seq"?: number,"speaker"?: string | null,"start_ms"?: number | null
                  }
                  Update: {
                    "approximate"?: boolean,"company_id"?: string,"content"?: string,"created_at"?: string,"end_ms"?: number | null,"id"?: string,"idx"?: number,"meeting_id"?: string,"part_seq"?: number,"speaker"?: string | null,"start_ms"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "meeting_segments_meeting_id_company_id_fkey"
      columns: ["meeting_id","company_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"meeting_shares": {
                  Row: {
                    "company_id": string,"created_at": string,"meeting_id": string,"shared_by": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"meeting_id": string,"shared_by"?: string | null,"user_id": string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"meeting_id"?: string,"shared_by"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meeting_shares_meeting_id_company_id_fkey"
      columns: ["meeting_id","company_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "meeting_shares_shared_by_fkey"
      columns: ["shared_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meeting_shares_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"meetings": {
                  Row: {
                    "client_id": string | null,"company_id": string,"created_at": string,"created_by": string | null,"duration_ms": number,"ended_at": string | null,"error_code": string | null,"id": string,"job_attempts": number,"job_locked_at": string | null,"locale": string,"media": Json | null,"media_attempts": number,"media_locked_at": string | null,"media_worker": string | null,"meeting_type": string | null,"project_id": string | null,"report": Json | null,"report_model": string | null,"reported_at": string | null,"simulated": boolean,"source": string,"source_path": string | null,"speaker_source": string | null,"started_at": string,"status": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id"?: string | null,"company_id": string,"created_at"?: string,"created_by"?: string | null,"duration_ms"?: number,"ended_at"?: string | null,"error_code"?: string | null,"id"?: string,"job_attempts"?: number,"job_locked_at"?: string | null,"locale"?: string,"media"?: Json | null,"media_attempts"?: number,"media_locked_at"?: string | null,"media_worker"?: string | null,"meeting_type"?: string | null,"project_id"?: string | null,"report"?: Json | null,"report_model"?: string | null,"reported_at"?: string | null,"simulated"?: boolean,"source": string,"source_path"?: string | null,"speaker_source"?: string | null,"started_at"?: string,"status": string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "client_id"?: string | null,"company_id"?: string,"created_at"?: string,"created_by"?: string | null,"duration_ms"?: number,"ended_at"?: string | null,"error_code"?: string | null,"id"?: string,"job_attempts"?: number,"job_locked_at"?: string | null,"locale"?: string,"media"?: Json | null,"media_attempts"?: number,"media_locked_at"?: string | null,"media_worker"?: string | null,"meeting_type"?: string | null,"project_id"?: string | null,"report"?: Json | null,"report_model"?: string | null,"reported_at"?: string | null,"simulated"?: boolean,"source"?: string,"source_path"?: string | null,"speaker_source"?: string | null,"started_at"?: string,"status"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "meetings_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meetings_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meetings_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "meetings_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"member_quotas": {
                  Row: {
                    "company_id": string,"monthly_credits": number,"updated_at": string,"updated_by": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"monthly_credits": number,"updated_at"?: string,"updated_by"?: string | null,"user_id": string
                  }
                  Update: {
                    "company_id"?: string,"monthly_credits"?: number,"updated_at"?: string,"updated_by"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_quotas_company_id_user_id_fkey"
      columns: ["company_id","user_id"]
isOneToOne: true
      referencedRelation: "company_members"
      referencedColumns: ["company_id","user_id"]
    },{
      foreignKeyName: "member_quotas_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "member_quotas_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"memory_care": {
                  Row: {
                    "company_id": string,"gaps": NonNullable<Json>,"last_at": string | null,"locked_until": string | null,"space_id": string,"started_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"gaps"?: NonNullable<Json>,"last_at"?: string | null,"locked_until"?: string | null,"space_id": string,"started_at"?: string | null
                  }
                  Update: {
                    "company_id"?: string,"gaps"?: NonNullable<Json>,"last_at"?: string | null,"locked_until"?: string | null,"space_id"?: string,"started_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_care_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"memory_care_log": {
                  Row: {
                    "action": string,"company_id": string,"created_at": string,"entry_id": string,"id": string,"kept_id": string | null,"space_id": string,"undone_at": string | null,"undone_by": string | null,"why": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"company_id": string,"created_at"?: string,"entry_id": string,"id"?: string,"kept_id"?: string | null,"space_id": string,"undone_at"?: string | null,"undone_by"?: string | null,"why"?: string
                  }
                  Update: {
                    "action"?: string,"company_id"?: string,"created_at"?: string,"entry_id"?: string,"id"?: string,"kept_id"?: string | null,"space_id"?: string,"undone_at"?: string | null,"undone_by"?: string | null,"why"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_care_log_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_care_log_kept_id_fkey"
      columns: ["kept_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_care_log_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_care_log_undone_by_fkey"
      columns: ["undone_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"memory_entries": {
                  Row: {
                    "attributes": NonNullable<Json>,"author_id": string | null,"company_id": string,"confidence": number | null,"confirmed_at": string | null,"confirmed_by": string | null,"content": string,"created_at": string,"effective_at": string | null,"embedding": string | null,"embedding_model": string | null,"expires_at": string | null,"id": string,"kind": string,"scanned_at": string | null,"source_ref": NonNullable<Json>,"source_type": string,"space_id": string,"status": string,"subject_key": string | null,"superseded_at": string | null,"superseded_by": string | null,"title": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attributes"?: NonNullable<Json>,"author_id"?: string | null,"company_id"?: string,"confidence"?: number | null,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"content": string,"created_at"?: string,"effective_at"?: string | null,"embedding"?: string | null,"embedding_model"?: string | null,"expires_at"?: string | null,"id"?: string,"kind"?: string,"scanned_at"?: string | null,"source_ref"?: NonNullable<Json>,"source_type"?: string,"space_id": string,"status"?: string,"subject_key"?: string | null,"superseded_at"?: string | null,"superseded_by"?: string | null,"title": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "attributes"?: NonNullable<Json>,"author_id"?: string | null,"company_id"?: string,"confidence"?: number | null,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"content"?: string,"created_at"?: string,"effective_at"?: string | null,"embedding"?: string | null,"embedding_model"?: string | null,"expires_at"?: string | null,"id"?: string,"kind"?: string,"scanned_at"?: string | null,"source_ref"?: NonNullable<Json>,"source_type"?: string,"space_id"?: string,"status"?: string,"subject_key"?: string | null,"superseded_at"?: string | null,"superseded_by"?: string | null,"title"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_entries_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_entries_confirmed_by_fkey"
      columns: ["confirmed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_entries_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_entries_superseded_by_fkey"
      columns: ["superseded_by"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_entries_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"memory_entry_versions": {
                  Row: {
                    "company_id": string,"content": string,"edited_by": string | null,"entry_id": string,"id": string,"kind": string,"replaced_at": string,"space_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"content": string,"edited_by"?: string | null,"entry_id": string,"id"?: string,"kind": string,"replaced_at"?: string,"space_id": string,"title": string
                  }
                  Update: {
                    "company_id"?: string,"content"?: string,"edited_by"?: string | null,"entry_id"?: string,"id"?: string,"kind"?: string,"replaced_at"?: string,"space_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_entry_versions_edited_by_fkey"
      columns: ["edited_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_entry_versions_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_entry_versions_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"memory_flags": {
                  Row: {
                    "company_id": string,"decided_at": string | null,"decided_by": string | null,"detected_at": string,"entry_a": string,"entry_b": string,"id": string,"kind": string,"reason": string,"resolution": string | null,"space_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"decided_at"?: string | null,"decided_by"?: string | null,"detected_at"?: string,"entry_a": string,"entry_b": string,"id"?: string,"kind": string,"reason": string,"resolution"?: string | null,"space_id": string,"status"?: string
                  }
                  Update: {
                    "company_id"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"detected_at"?: string,"entry_a"?: string,"entry_b"?: string,"id"?: string,"kind"?: string,"reason"?: string,"resolution"?: string | null,"space_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_flags_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_flags_entry_a_fkey"
      columns: ["entry_a"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_flags_entry_b_fkey"
      columns: ["entry_b"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_flags_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"memory_jobs": {
                  Row: {
                    "attempts": number,"company_id": string,"confirmed": number,"conversation_id": string,"created_at": string,"entry_ids": (string)[],"error_code": string | null,"finished_at": string | null,"forgotten_at": string | null,"id": string,"kept_private": number,"learned": number,"locked_at": string | null,"message_id": string,"proposed": number,"space_id": string,"status": string,"superseded": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"company_id": string,"confirmed"?: number,"conversation_id": string,"created_at"?: string,"entry_ids"?: (string)[],"error_code"?: string | null,"finished_at"?: string | null,"forgotten_at"?: string | null,"id"?: string,"kept_private"?: number,"learned"?: number,"locked_at"?: string | null,"message_id": string,"proposed"?: number,"space_id": string,"status"?: string,"superseded"?: number,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"company_id"?: string,"confirmed"?: number,"conversation_id"?: string,"created_at"?: string,"entry_ids"?: (string)[],"error_code"?: string | null,"finished_at"?: string | null,"forgotten_at"?: string | null,"id"?: string,"kept_private"?: number,"learned"?: number,"locked_at"?: string | null,"message_id"?: string,"proposed"?: number,"space_id"?: string,"status"?: string,"superseded"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_jobs_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_jobs_message_id_conversation_id_fkey"
      columns: ["message_id","conversation_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id","conversation_id"]
    },{
      foreignKeyName: "memory_jobs_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_jobs_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"memory_maintenance": {
                  Row: {
                    "detail": NonNullable<Json>,"last_run_at": string | null,"locked_until": string | null,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "detail"?: NonNullable<Json>,"last_run_at"?: string | null,"locked_until"?: string | null,"name": string
                  }
                  Update: {
                    "detail"?: NonNullable<Json>,"last_run_at"?: string | null,"locked_until"?: string | null,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"memory_space_grants": {
                  Row: {
                    "can_read": boolean,"can_write": boolean,"category_id": string,"company_id": string,"space_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "can_read"?: boolean,"can_write"?: boolean,"category_id": string,"company_id": string,"space_id": string
                  }
                  Update: {
                    "can_read"?: boolean,"can_write"?: boolean,"category_id"?: string,"company_id"?: string,"space_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_space_grants_category_id_company_id_fkey"
      columns: ["category_id","company_id"]
isOneToOne: false
      referencedRelation: "permission_categories"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_space_grants_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"memory_spaces": {
                  Row: {
                    "blocked_providers": (Database["public"]['Enums']["ai_provider"])[],"client_id": string | null,"company_id": string,"created_at": string,"id": string,"kind": Database["public"]['Enums']["memory_kind"],"project_id": string | null,"team_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_providers"?: (Database["public"]['Enums']["ai_provider"])[],"client_id"?: string | null,"company_id": string,"created_at"?: string,"id"?: string,"kind": Database["public"]['Enums']["memory_kind"],"project_id"?: string | null,"team_id"?: string | null
                  }
                  Update: {
                    "blocked_providers"?: (Database["public"]['Enums']["ai_provider"])[],"client_id"?: string | null,"company_id"?: string,"created_at"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["memory_kind"],"project_id"?: string | null,"team_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_spaces_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_spaces_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_spaces_project_id_company_id_fkey"
      columns: ["project_id","company_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "memory_spaces_team_id_company_id_fkey"
      columns: ["team_id","company_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"memory_suggestions": {
                  Row: {
                    "attributes": NonNullable<Json>,"company_id": string,"conflicts_with": string | null,"content": string,"created_at": string,"decided_at": string | null,"decided_by": string | null,"entry_id": string | null,"fact_kind": string | null,"id": string,"kind": string,"proposed_by": string | null,"reason": string | null,"source_ref": NonNullable<Json>,"source_space_id": string | null,"space_id": string,"status": string,"subject_key": string | null,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attributes"?: NonNullable<Json>,"company_id"?: string,"conflicts_with"?: string | null,"content": string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"entry_id"?: string | null,"fact_kind"?: string | null,"id"?: string,"kind": string,"proposed_by"?: string | null,"reason"?: string | null,"source_ref"?: NonNullable<Json>,"source_space_id"?: string | null,"space_id": string,"status"?: string,"subject_key"?: string | null,"title": string
                  }
                  Update: {
                    "attributes"?: NonNullable<Json>,"company_id"?: string,"conflicts_with"?: string | null,"content"?: string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"entry_id"?: string | null,"fact_kind"?: string | null,"id"?: string,"kind"?: string,"proposed_by"?: string | null,"reason"?: string | null,"source_ref"?: NonNullable<Json>,"source_space_id"?: string | null,"space_id"?: string,"status"?: string,"subject_key"?: string | null,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "memory_suggestions_conflicts_with_fkey"
      columns: ["conflicts_with"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_suggestions_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_suggestions_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_suggestions_proposed_by_fkey"
      columns: ["proposed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_suggestions_source_space_id_fkey"
      columns: ["source_space_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memory_suggestions_space_id_company_id_fkey"
      columns: ["space_id","company_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"message_sources": {
                  Row: {
                    "char_end": number | null,"char_start": number | null,"chunk_id": string | null,"company_id": string,"conversation_id": string,"created_at": string,"document_id": string | null,"entry_id": string | null,"excerpt": string,"id": string,"meeting_id": string | null,"meeting_segment_id": string | null,"message_id": string,"page": number | null,"position": number,"removed_at": string | null,"source_date": string | null,"source_type": string,"space_id": string | null,"start_ms": number | null,"title": string,"why": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "char_end"?: number | null,"char_start"?: number | null,"chunk_id"?: string | null,"company_id"?: string,"conversation_id": string,"created_at"?: string,"document_id"?: string | null,"entry_id"?: string | null,"excerpt": string,"id"?: string,"meeting_id"?: string | null,"meeting_segment_id"?: string | null,"message_id": string,"page"?: number | null,"position": number,"removed_at"?: string | null,"source_date"?: string | null,"source_type": string,"space_id"?: string | null,"start_ms"?: number | null,"title": string,"why"?: Json | null
                  }
                  Update: {
                    "char_end"?: number | null,"char_start"?: number | null,"chunk_id"?: string | null,"company_id"?: string,"conversation_id"?: string,"created_at"?: string,"document_id"?: string | null,"entry_id"?: string | null,"excerpt"?: string,"id"?: string,"meeting_id"?: string | null,"meeting_segment_id"?: string | null,"message_id"?: string,"page"?: number | null,"position"?: number,"removed_at"?: string | null,"source_date"?: string | null,"source_type"?: string,"space_id"?: string | null,"start_ms"?: number | null,"title"?: string,"why"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_sources_chunk_id_fkey"
      columns: ["chunk_id"]
isOneToOne: false
      referencedRelation: "document_chunks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_sources_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_sources_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "memory_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_sources_meeting_id_fkey"
      columns: ["meeting_id"]
isOneToOne: false
      referencedRelation: "meetings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_sources_meeting_segment_id_fkey"
      columns: ["meeting_segment_id"]
isOneToOne: false
      referencedRelation: "meeting_segments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_sources_message_id_conversation_id_fkey"
      columns: ["message_id","conversation_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id","conversation_id"]
    },{
      foreignKeyName: "message_sources_space_id_fkey"
      columns: ["space_id"]
isOneToOne: false
      referencedRelation: "memory_spaces"
      referencedColumns: ["id"]
    }
                  ]
                },"messages": {
                  Row: {
                    "api_model_id": string | null,"author_id": string | null,"author_type": string,"company_id": string,"confrontation": Json | null,"content": string,"context_meta": Json | null,"conversation_id": string,"created_at": string,"error_code": string | null,"hide_counts": Json | null,"hide_modes": (string)[],"hide_spans": Json | null,"id": string,"input_tokens": number | null,"masked_content": string | null,"model_content": string | null,"model_id": string | null,"model_label": string | null,"no_memory": boolean,"output_tokens": number | null,"provider": Database["public"]['Enums']["ai_provider"] | null,"routing": Json | null,"seq": number,"status": string,"stop_requested_at": string | null,"superseded_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "api_model_id"?: string | null,"author_id"?: string | null,"author_type"?: string,"company_id"?: string,"confrontation"?: Json | null,"content"?: string,"context_meta"?: Json | null,"conversation_id": string,"created_at"?: string,"error_code"?: string | null,"hide_counts"?: Json | null,"hide_modes"?: (string)[],"hide_spans"?: Json | null,"id"?: string,"input_tokens"?: number | null,"masked_content"?: string | null,"model_content"?: string | null,"model_id"?: string | null,"model_label"?: string | null,"no_memory"?: boolean,"output_tokens"?: number | null,"provider"?: Database["public"]['Enums']["ai_provider"] | null,"routing"?: Json | null,"seq"?: number,"status"?: string,"stop_requested_at"?: string | null,"superseded_at"?: string | null
                  }
                  Update: {
                    "api_model_id"?: string | null,"author_id"?: string | null,"author_type"?: string,"company_id"?: string,"confrontation"?: Json | null,"content"?: string,"context_meta"?: Json | null,"conversation_id"?: string,"created_at"?: string,"error_code"?: string | null,"hide_counts"?: Json | null,"hide_modes"?: (string)[],"hide_spans"?: Json | null,"id"?: string,"input_tokens"?: number | null,"masked_content"?: string | null,"model_content"?: string | null,"model_id"?: string | null,"model_label"?: string | null,"no_memory"?: boolean,"output_tokens"?: number | null,"provider"?: Database["public"]['Enums']["ai_provider"] | null,"routing"?: Json | null,"seq"?: number,"status"?: string,"stop_requested_at"?: string | null,"superseded_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_conversation_id_company_id_fkey"
      columns: ["conversation_id","company_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","company_id"]
    }
                  ]
                },"permission_categories": {
                  Row: {
                    "company_id": string,"created_at": string,"description": string | null,"id": string,"name": string,"system_key": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"description"?: string | null,"id"?: string,"name": string,"system_key"?: string | null
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"description"?: string | null,"id"?: string,"name"?: string,"system_key"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "permission_categories_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"permission_category_members": {
                  Row: {
                    "added_at": string,"category_id": string,"company_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"category_id": string,"company_id": string,"user_id": string
                  }
                  Update: {
                    "added_at"?: string,"category_id"?: string,"company_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "permission_category_members_category_id_company_id_fkey"
      columns: ["category_id","company_id"]
isOneToOne: false
      referencedRelation: "permission_categories"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "permission_category_members_company_id_user_id_fkey"
      columns: ["company_id","user_id"]
isOneToOne: false
      referencedRelation: "company_members"
      referencedColumns: ["company_id","user_id"]
    },{
      foreignKeyName: "permission_category_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"personal_memory": {
                  Row: {
                    "company_id": string,"content": string,"created_at": string,"id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"content": string,"created_at"?: string,"id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "company_id"?: string,"content"?: string,"created_at"?: string,"id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "personal_memory_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "personal_memory_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"personal_tasks": {
                  Row: {
                    "company_id": string,"created_at": string,"done_at": string | null,"due_on": string | null,"id": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"done_at"?: string | null,"due_on"?: string | null,"id"?: string,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"done_at"?: string | null,"due_on"?: string | null,"id"?: string,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "personal_tasks_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "personal_tasks_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"plans": {
                  Row: {
                    "created_at": string,"description": string | null,"id": string,"is_active": boolean,"is_default": boolean,"monthly_credits": number,"monthly_price_per_seat": number | null,"name": string,"price_currency": string,"price_label": string | null,"seat_limit": number | null,"updated_at": string,"video_credits": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"is_default"?: boolean,"monthly_credits"?: number,"monthly_price_per_seat"?: number | null,"name": string,"price_currency"?: string,"price_label"?: string | null,"seat_limit"?: number | null,"updated_at"?: string,"video_credits"?: number
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"is_default"?: boolean,"monthly_credits"?: number,"monthly_price_per_seat"?: number | null,"name"?: string,"price_currency"?: string,"price_label"?: string | null,"seat_limit"?: number | null,"updated_at"?: string,"video_credits"?: number
                  }
                  Relationships: [
                    
                  ]
                },"platform_admin_invites": {
                  Row: {
                    "created_at": string,"email": string,"invited_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"invited_by"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"invited_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "platform_admin_invites_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_admins": {
                  Row: {
                    "created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"platform_check_runs": {
                  Row: {
                    "commit_sha": string | null,"finished_at": string,"github_run_id": number | null,"id": string,"results": NonNullable<Json>,"started_at": string,"status": string,"version": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "commit_sha"?: string | null,"finished_at"?: string,"github_run_id"?: number | null,"id"?: string,"results"?: NonNullable<Json>,"started_at"?: string,"status": string,"version"?: string | null
                  }
                  Update: {
                    "commit_sha"?: string | null,"finished_at"?: string,"github_run_id"?: number | null,"id"?: string,"results"?: NonNullable<Json>,"started_at"?: string,"status"?: string,"version"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"platform_fix_requests": {
                  Row: {
                    "created_at": string,"id": string,"request": string,"requested_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"request": string,"requested_by"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"request"?: string,"requested_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "platform_fix_requests_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"platform_heartbeats": {
                  Row: {
                    "at": string,"detail": NonNullable<Json>,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"detail"?: NonNullable<Json>,"name": string
                  }
                  Update: {
                    "at"?: string,"detail"?: NonNullable<Json>,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"platform_settings": {
                  Row: {
                    "agent_run_credits": number,"app_review_enabled": boolean,"avatar_cost_usd": number,"avatar_credits": number,"company_deletion_grace_days": number,"dictation_cost_usd_per_minute": number,"dictation_credits_per_minute": number,"id": boolean,"image_cost_usd": number,"image_credits": number,"open_signup": boolean,"research_credits": number,"updated_at": string,"updated_by": string | null,"usd_to_eur": number | null,"video_apps_enabled": boolean,"web_search_cost_usd": number,"web_search_credits": number
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_run_credits"?: number,"app_review_enabled"?: boolean,"avatar_cost_usd"?: number,"avatar_credits"?: number,"company_deletion_grace_days"?: number,"dictation_cost_usd_per_minute"?: number,"dictation_credits_per_minute"?: number,"id"?: boolean,"image_cost_usd"?: number,"image_credits"?: number,"open_signup"?: boolean,"research_credits"?: number,"updated_at"?: string,"updated_by"?: string | null,"usd_to_eur"?: number | null,"video_apps_enabled"?: boolean,"web_search_cost_usd"?: number,"web_search_credits"?: number
                  }
                  Update: {
                    "agent_run_credits"?: number,"app_review_enabled"?: boolean,"avatar_cost_usd"?: number,"avatar_credits"?: number,"company_deletion_grace_days"?: number,"dictation_cost_usd_per_minute"?: number,"dictation_credits_per_minute"?: number,"id"?: boolean,"image_cost_usd"?: number,"image_credits"?: number,"open_signup"?: boolean,"research_credits"?: number,"updated_at"?: string,"updated_by"?: string | null,"usd_to_eur"?: number | null,"video_apps_enabled"?: boolean,"web_search_cost_usd"?: number,"web_search_credits"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "platform_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "active_company_id": string | null,"avatar_path": string | null,"avatar_pending_path": string | null,"avatar_url": string | null,"created_at": string,"email": string,"full_name": string | null,"id": string,"locale": string | null,"password_set_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_company_id"?: string | null,"avatar_path"?: string | null,"avatar_pending_path"?: string | null,"avatar_url"?: string | null,"created_at"?: string,"email": string,"full_name"?: string | null,"id": string,"locale"?: string | null,"password_set_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "active_company_id"?: string | null,"avatar_path"?: string | null,"avatar_pending_path"?: string | null,"avatar_url"?: string | null,"created_at"?: string,"email"?: string,"full_name"?: string | null,"id"?: string,"locale"?: string | null,"password_set_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_active_company_id_fkey"
      columns: ["active_company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "archived_at": string | null,"client_id": string | null,"company_id": string,"created_at": string,"created_by": string | null,"description": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"client_id"?: string | null,"company_id": string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name": string
                  }
                  Update: {
                    "archived_at"?: string | null,"client_id"?: string | null,"company_id"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_client_id_company_id_fkey"
      columns: ["client_id","company_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "projects_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limit_counters": {
                  Row: {
                    "bucket": string,"hits": number,"user_id": string,"window_seconds": number,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": string,"hits"?: number,"user_id": string,"window_seconds"?: number,"window_start": string
                  }
                  Update: {
                    "bucket"?: string,"hits"?: number,"user_id"?: string,"window_seconds"?: number,"window_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rate_limit_counters_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"render_jobs": {
                  Row: {
                    "attempts": number,"cancel_requested_at": string | null,"company_id": string,"conversation_id": string,"created_at": string,"created_by": string | null,"credits_charged": number | null,"credits_reserved": number,"duration_seconds": number,"error_code": string | null,"finished_at": string | null,"formats": (string)[],"heartbeat_at": string | null,"id": string,"input": NonNullable<Json>,"kind": string,"locked_by": string | null,"message_id": string,"outputs": NonNullable<Json>,"progress": number,"stage": string | null,"started_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"cancel_requested_at"?: string | null,"company_id": string,"conversation_id": string,"created_at"?: string,"created_by"?: string | null,"credits_charged"?: number | null,"credits_reserved": number,"duration_seconds": number,"error_code"?: string | null,"finished_at"?: string | null,"formats": (string)[],"heartbeat_at"?: string | null,"id"?: string,"input": NonNullable<Json>,"kind": string,"locked_by"?: string | null,"message_id": string,"outputs"?: NonNullable<Json>,"progress"?: number,"stage"?: string | null,"started_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "attempts"?: number,"cancel_requested_at"?: string | null,"company_id"?: string,"conversation_id"?: string,"created_at"?: string,"created_by"?: string | null,"credits_charged"?: number | null,"credits_reserved"?: number,"duration_seconds"?: number,"error_code"?: string | null,"finished_at"?: string | null,"formats"?: (string)[],"heartbeat_at"?: string | null,"id"?: string,"input"?: NonNullable<Json>,"kind"?: string,"locked_by"?: string | null,"message_id"?: string,"outputs"?: NonNullable<Json>,"progress"?: number,"stage"?: string | null,"started_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "render_jobs_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "render_jobs_conversation_id_company_id_fkey"
      columns: ["conversation_id","company_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "render_jobs_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "render_jobs_message_id_conversation_id_fkey"
      columns: ["message_id","conversation_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id","conversation_id"]
    }
                  ]
                },"render_rates": {
                  Row: {
                    "credits_per_second": number,"kind": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "credits_per_second": number,"kind": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "credits_per_second"?: number,"kind"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "render_rates_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_activity": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"details": NonNullable<Json>,"entity_id": string | null,"entity_type": string,"id": number
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type": string,"id"?: never
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type"?: string,"id"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_activity_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_attachments": {
                  Row: {
                    "created_at": string,"created_by": string | null,"entity_id": string,"entity_type": string,"id": string,"kind": string,"label": string,"mime_type": string | null,"size_bytes": number | null,"storage_path": string | null,"url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"entity_id": string,"entity_type": string,"id"?: string,"kind": string,"label": string,"mime_type"?: string | null,"size_bytes"?: number | null,"storage_path"?: string | null,"url"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"entity_id"?: string,"entity_type"?: string,"id"?: string,"kind"?: string,"label"?: string,"mime_type"?: string | null,"size_bytes"?: number | null,"storage_path"?: string | null,"url"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_attachments_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_categories": {
                  Row: {
                    "created_at": string,"created_by": string | null,"icon": string,"id": string,"key": string | null,"name": string | null,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"icon"?: string,"id"?: string,"key"?: string | null,"name"?: string | null,"sort_order"?: number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"icon"?: string,"id"?: string,"key"?: string | null,"name"?: string | null,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_categories_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_comments": {
                  Row: {
                    "author_id": string | null,"body": string,"created_at": string,"entity_id": string,"entity_type": string,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"body": string,"created_at"?: string,"entity_id": string,"entity_type": string,"id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "author_id"?: string | null,"body"?: string,"created_at"?: string,"entity_id"?: string,"entity_type"?: string,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_comments_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_company_links": {
                  Row: {
                    "company_id": string,"created_at": string,"created_by": string | null,"entity_id": string,"entity_type": string,"id": string,"note": string | null,"role": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"created_by"?: string | null,"entity_id": string,"entity_type": string,"id"?: string,"note"?: string | null,"role"?: string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"created_by"?: string | null,"entity_id"?: string,"entity_type"?: string,"id"?: string,"note"?: string | null,"role"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_company_links_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_company_links_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_decisions": {
                  Row: {
                    "archived_at": string | null,"choice": string | null,"created_at": string,"created_by": string | null,"decided_on": string | null,"document_id": string | null,"evidence": string | null,"id": string,"options": string | null,"owner_id": string | null,"project_id": string | null,"reasons": string | null,"review_condition": string | null,"review_on": string | null,"status": string,"subject": string,"test_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"choice"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_on"?: string | null,"document_id"?: string | null,"evidence"?: string | null,"id"?: string,"options"?: string | null,"owner_id"?: string | null,"project_id"?: string | null,"reasons"?: string | null,"review_condition"?: string | null,"review_on"?: string | null,"status"?: string,"subject": string,"test_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"choice"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_on"?: string | null,"document_id"?: string | null,"evidence"?: string | null,"id"?: string,"options"?: string | null,"owner_id"?: string | null,"project_id"?: string | null,"reasons"?: string | null,"review_condition"?: string | null,"review_on"?: string | null,"status"?: string,"subject"?: string,"test_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_decisions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_decisions_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "scale_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_decisions_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_decisions_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_decisions_test_id_fkey"
      columns: ["test_id"]
isOneToOne: false
      referencedRelation: "scale_tests"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_document_visits": {
                  Row: {
                    "document_id": string,"opened_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "document_id": string,"opened_at"?: string,"user_id": string
                  }
                  Update: {
                    "document_id"?: string,"opened_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_document_visits_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "scale_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_document_visits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_documents": {
                  Row: {
                    "archived_at": string | null,"body_text": string,"category_id": string | null,"content": NonNullable<Json>,"created_at": string,"created_by": string | null,"id": string,"is_pinned": boolean,"legacy_ref": string | null,"project_id": string | null,"tags": (string)[],"template_key": string | null,"title": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"body_text"?: string,"category_id"?: string | null,"content"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"is_pinned"?: boolean,"legacy_ref"?: string | null,"project_id"?: string | null,"tags"?: (string)[],"template_key"?: string | null,"title": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"body_text"?: string,"category_id"?: string | null,"content"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"is_pinned"?: boolean,"legacy_ref"?: string | null,"project_id"?: string | null,"tags"?: (string)[],"template_key"?: string | null,"title"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_documents_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "scale_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_documents_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_documents_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_documents_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_measurements": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"kind": string,"metric_id": string,"note": string | null,"period_start": string,"updated_at": string,"value": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: string,"metric_id": string,"note"?: string | null,"period_start": string,"updated_at"?: string,"value": number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: string,"metric_id"?: string,"note"?: string | null,"period_start"?: string,"updated_at"?: string,"value"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_measurements_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_measurements_metric_id_fkey"
      columns: ["metric_id"]
isOneToOne: false
      referencedRelation: "scale_metrics"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_metrics": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"created_by": string | null,"definition": string | null,"id": string,"name": string,"period": string,"sort_order": number,"source": string,"template_key": string | null,"unit": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"definition"?: string | null,"id"?: string,"name": string,"period"?: string,"sort_order"?: number,"source"?: string,"template_key"?: string | null,"unit"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"definition"?: string | null,"id"?: string,"name"?: string,"period"?: string,"sort_order"?: number,"source"?: string,"template_key"?: string | null,"unit"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_metrics_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_milestone_documents": {
                  Row: {
                    "created_at": string,"document_id": string,"milestone_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_id": string,"milestone_id": string
                  }
                  Update: {
                    "created_at"?: string,"document_id"?: string,"milestone_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_milestone_documents_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "scale_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_milestone_documents_milestone_id_fkey"
      columns: ["milestone_id"]
isOneToOne: false
      referencedRelation: "scale_milestones"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_milestones": {
                  Row: {
                    "achieved_date": string | null,"archived_at": string | null,"category_id": string | null,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"legacy_objective_id": string | null,"legacy_project_id": string | null,"project_id": string | null,"sort_order": number,"status": string,"target_date": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "achieved_date"?: string | null,"archived_at"?: string | null,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"legacy_objective_id"?: string | null,"legacy_project_id"?: string | null,"project_id"?: string | null,"sort_order"?: number,"status"?: string,"target_date"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "achieved_date"?: string | null,"archived_at"?: string | null,"category_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"legacy_objective_id"?: string | null,"legacy_project_id"?: string | null,"project_id"?: string | null,"sort_order"?: number,"status"?: string,"target_date"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_milestones_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "scale_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_milestones_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_milestones_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_objectives": {
                  Row: {
                    "archived_at": string | null,"baseline": number | null,"created_at": string,"created_by": string | null,"current_value": number | null,"description": string | null,"due_date": string | null,"id": string,"is_focus": boolean,"kind": string,"metric": string | null,"metric_source": string | null,"metric_updated_at": string | null,"owner_id": string | null,"sort_order": number,"status": string,"target": number | null,"template_key": string | null,"title": string,"unit": string | null,"updated_at": string,"validation_state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"baseline"?: number | null,"created_at"?: string,"created_by"?: string | null,"current_value"?: number | null,"description"?: string | null,"due_date"?: string | null,"id"?: string,"is_focus"?: boolean,"kind"?: string,"metric"?: string | null,"metric_source"?: string | null,"metric_updated_at"?: string | null,"owner_id"?: string | null,"sort_order"?: number,"status"?: string,"target"?: number | null,"template_key"?: string | null,"title": string,"unit"?: string | null,"updated_at"?: string,"validation_state"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"baseline"?: number | null,"created_at"?: string,"created_by"?: string | null,"current_value"?: number | null,"description"?: string | null,"due_date"?: string | null,"id"?: string,"is_focus"?: boolean,"kind"?: string,"metric"?: string | null,"metric_source"?: string | null,"metric_updated_at"?: string | null,"owner_id"?: string | null,"sort_order"?: number,"status"?: string,"target"?: number | null,"template_key"?: string | null,"title"?: string,"unit"?: string | null,"updated_at"?: string,"validation_state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_objectives_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_objectives_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_observations": {
                  Row: {
                    "body": string,"created_at": string,"created_by": string | null,"id": string,"kind": string,"observed_on": string,"test_id": string,"unit": string | null,"updated_at": string,"value": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: string,"observed_on"?: string,"test_id": string,"unit"?: string | null,"updated_at"?: string,"value"?: number | null
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: string,"observed_on"?: string,"test_id"?: string,"unit"?: string | null,"updated_at"?: string,"value"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_observations_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_observations_test_id_fkey"
      columns: ["test_id"]
isOneToOne: false
      referencedRelation: "scale_tests"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_project_dependencies": {
                  Row: {
                    "created_at": string,"depends_on_id": string,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"depends_on_id": string,"project_id": string
                  }
                  Update: {
                    "created_at"?: string,"depends_on_id"?: string,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_project_dependencies_depends_on_id_fkey"
      columns: ["depends_on_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_project_dependencies_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_projects": {
                  Row: {
                    "achieved_date": string | null,"archived_at": string | null,"axis": string | null,"created_at": string,"created_by": string | null,"description": string | null,"health": string,"horizon": string | null,"id": string,"next_action": string | null,"objective_id": string | null,"outcome": string | null,"owner_id": string | null,"priority": string,"sort_order": number,"start_date": string | null,"status": string,"success_criterion": string | null,"target_date": string | null,"template_key": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "achieved_date"?: string | null,"archived_at"?: string | null,"axis"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"health"?: string,"horizon"?: string | null,"id"?: string,"next_action"?: string | null,"objective_id"?: string | null,"outcome"?: string | null,"owner_id"?: string | null,"priority"?: string,"sort_order"?: number,"start_date"?: string | null,"status"?: string,"success_criterion"?: string | null,"target_date"?: string | null,"template_key"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "achieved_date"?: string | null,"archived_at"?: string | null,"axis"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"health"?: string,"horizon"?: string | null,"id"?: string,"next_action"?: string | null,"objective_id"?: string | null,"outcome"?: string | null,"owner_id"?: string | null,"priority"?: string,"sort_order"?: number,"start_date"?: string | null,"status"?: string,"success_criterion"?: string | null,"target_date"?: string | null,"template_key"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_projects_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_projects_objective_id_fkey"
      columns: ["objective_id"]
isOneToOne: false
      referencedRelation: "scale_objectives"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_projects_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_saved_views": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"id": string,"name": string,"owner_id": string | null,"section": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"name": string,"owner_id"?: string | null,"section": string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string | null,"section"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_saved_views_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_settings": {
                  Row: {
                    "id": boolean,"launch_target": string | null,"onboarded_at": string | null,"team_note": string | null,"updated_at": string,"updated_by": string | null,"weekly_capacity_hours": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"launch_target"?: string | null,"onboarded_at"?: string | null,"team_note"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"weekly_capacity_hours"?: number | null
                  }
                  Update: {
                    "id"?: boolean,"launch_target"?: string | null,"onboarded_at"?: string | null,"team_note"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"weekly_capacity_hours"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_simulations": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"created_by": string | null,"id": string,"inputs": NonNullable<Json>,"name": string,"note": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"inputs"?: NonNullable<Json>,"name": string,"note"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"inputs"?: NonNullable<Json>,"name"?: string,"note"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_simulations_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_task_dependencies": {
                  Row: {
                    "created_at": string,"depends_on_id": string,"task_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"depends_on_id": string,"task_id": string
                  }
                  Update: {
                    "created_at"?: string,"depends_on_id"?: string,"task_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_task_dependencies_depends_on_id_fkey"
      columns: ["depends_on_id"]
isOneToOne: false
      referencedRelation: "scale_tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_task_dependencies_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "scale_tasks"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_task_documents": {
                  Row: {
                    "created_at": string,"document_id": string,"task_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_id": string,"task_id": string
                  }
                  Update: {
                    "created_at"?: string,"document_id"?: string,"task_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_task_documents_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "scale_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_task_documents_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "scale_tasks"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_tasks": {
                  Row: {
                    "archived_at": string | null,"blocked_reason": string | null,"category_id": string | null,"commercial_urgency": string,"completed_at": string | null,"confidence": number | null,"created_at": string,"created_by": string | null,"description": string | null,"done_criterion": string | null,"due_date": string | null,"effort": number | null,"estimate_hours": number | null,"expected_result": string | null,"id": string,"impact": number | null,"kind": string,"milestone_id": string | null,"objective_id": string | null,"owner_id": string | null,"parent_id": string | null,"priority": string,"project_id": string | null,"recurrence": string | null,"sort_order": number,"start_date": string | null,"status": string,"test_id": string | null,"title": string,"updated_at": string,"week_start": string | null,"why": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"blocked_reason"?: string | null,"category_id"?: string | null,"commercial_urgency"?: string,"completed_at"?: string | null,"confidence"?: number | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"done_criterion"?: string | null,"due_date"?: string | null,"effort"?: number | null,"estimate_hours"?: number | null,"expected_result"?: string | null,"id"?: string,"impact"?: number | null,"kind"?: string,"milestone_id"?: string | null,"objective_id"?: string | null,"owner_id"?: string | null,"parent_id"?: string | null,"priority"?: string,"project_id"?: string | null,"recurrence"?: string | null,"sort_order"?: number,"start_date"?: string | null,"status"?: string,"test_id"?: string | null,"title": string,"updated_at"?: string,"week_start"?: string | null,"why"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"blocked_reason"?: string | null,"category_id"?: string | null,"commercial_urgency"?: string,"completed_at"?: string | null,"confidence"?: number | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"done_criterion"?: string | null,"due_date"?: string | null,"effort"?: number | null,"estimate_hours"?: number | null,"expected_result"?: string | null,"id"?: string,"impact"?: number | null,"kind"?: string,"milestone_id"?: string | null,"objective_id"?: string | null,"owner_id"?: string | null,"parent_id"?: string | null,"priority"?: string,"project_id"?: string | null,"recurrence"?: string | null,"sort_order"?: number,"start_date"?: string | null,"status"?: string,"test_id"?: string | null,"title"?: string,"updated_at"?: string,"week_start"?: string | null,"why"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_tasks_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "scale_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_milestone_id_fkey"
      columns: ["milestone_id"]
isOneToOne: false
      referencedRelation: "scale_milestones"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_objective_id_fkey"
      columns: ["objective_id"]
isOneToOne: false
      referencedRelation: "scale_objectives"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "scale_tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tasks_test_id_fkey"
      columns: ["test_id"]
isOneToOne: false
      referencedRelation: "scale_tests"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_test_comparisons": {
                  Row: {
                    "conditions": string | null,"created_at": string,"id": string,"label": string,"notes": string | null,"sort_order": number,"test_id": string,"updated_at": string,"with_corrections": number | null,"with_cost": number | null,"with_minutes": number | null,"with_quality": number | null,"without_corrections": number | null,"without_cost": number | null,"without_minutes": number | null,"without_quality": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "conditions"?: string | null,"created_at"?: string,"id"?: string,"label": string,"notes"?: string | null,"sort_order"?: number,"test_id": string,"updated_at"?: string,"with_corrections"?: number | null,"with_cost"?: number | null,"with_minutes"?: number | null,"with_quality"?: number | null,"without_corrections"?: number | null,"without_cost"?: number | null,"without_minutes"?: number | null,"without_quality"?: number | null
                  }
                  Update: {
                    "conditions"?: string | null,"created_at"?: string,"id"?: string,"label"?: string,"notes"?: string | null,"sort_order"?: number,"test_id"?: string,"updated_at"?: string,"with_corrections"?: number | null,"with_cost"?: number | null,"with_minutes"?: number | null,"with_quality"?: number | null,"without_corrections"?: number | null,"without_cost"?: number | null,"without_minutes"?: number | null,"without_quality"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_test_comparisons_test_id_fkey"
      columns: ["test_id"]
isOneToOne: false
      referencedRelation: "scale_tests"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_tests": {
                  Row: {
                    "archived_at": string | null,"audience": string | null,"baseline": string | null,"budget_actual": number | null,"budget_planned": number | null,"category": string | null,"channel": string | null,"conclusion": string | null,"conclusion_note": string | null,"continuation": string | null,"created_at": string,"created_by": string | null,"end_date": string | null,"hypothesis": string | null,"id": string,"importance": string | null,"limits": string | null,"metrics": string | null,"next_actions": string | null,"objective_id": string | null,"owner_id": string | null,"project_id": string | null,"protocol": string | null,"results": string | null,"segment": string | null,"start_date": string | null,"started_at": string | null,"status": string,"success_criterion": string | null,"template_key": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"audience"?: string | null,"baseline"?: string | null,"budget_actual"?: number | null,"budget_planned"?: number | null,"category"?: string | null,"channel"?: string | null,"conclusion"?: string | null,"conclusion_note"?: string | null,"continuation"?: string | null,"created_at"?: string,"created_by"?: string | null,"end_date"?: string | null,"hypothesis"?: string | null,"id"?: string,"importance"?: string | null,"limits"?: string | null,"metrics"?: string | null,"next_actions"?: string | null,"objective_id"?: string | null,"owner_id"?: string | null,"project_id"?: string | null,"protocol"?: string | null,"results"?: string | null,"segment"?: string | null,"start_date"?: string | null,"started_at"?: string | null,"status"?: string,"success_criterion"?: string | null,"template_key"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"audience"?: string | null,"baseline"?: string | null,"budget_actual"?: number | null,"budget_planned"?: number | null,"category"?: string | null,"channel"?: string | null,"conclusion"?: string | null,"conclusion_note"?: string | null,"continuation"?: string | null,"created_at"?: string,"created_by"?: string | null,"end_date"?: string | null,"hypothesis"?: string | null,"id"?: string,"importance"?: string | null,"limits"?: string | null,"metrics"?: string | null,"next_actions"?: string | null,"objective_id"?: string | null,"owner_id"?: string | null,"project_id"?: string | null,"protocol"?: string | null,"results"?: string | null,"segment"?: string | null,"start_date"?: string | null,"started_at"?: string | null,"status"?: string,"success_criterion"?: string | null,"template_key"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_tests_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tests_objective_id_fkey"
      columns: ["objective_id"]
isOneToOne: false
      referencedRelation: "scale_objectives"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tests_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "scale_tests_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "scale_projects"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_weekly_reviews": {
                  Row: {
                    "blocked": string | null,"completed_at": string | null,"created_by": string | null,"decisions": string | null,"done_summary": string | null,"learned": string | null,"next_priorities": string | null,"updated_at": string,"week_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked"?: string | null,"completed_at"?: string | null,"created_by"?: string | null,"decisions"?: string | null,"done_summary"?: string | null,"learned"?: string | null,"next_priorities"?: string | null,"updated_at"?: string,"week_start": string
                  }
                  Update: {
                    "blocked"?: string | null,"completed_at"?: string | null,"created_by"?: string | null,"decisions"?: string | null,"done_summary"?: string | null,"learned"?: string | null,"next_priorities"?: string | null,"updated_at"?: string,"week_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scale_weekly_reviews_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"scale_weeks": {
                  Row: {
                    "capacity_hours": number | null,"priority_task_ids": (string)[],"updated_at": string,"week_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capacity_hours"?: number | null,"priority_task_ids"?: (string)[],"updated_at"?: string,"week_start": string
                  }
                  Update: {
                    "capacity_hours"?: number | null,"priority_task_ids"?: (string)[],"updated_at"?: string,"week_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"sensitive_terms": {
                  Row: {
                    "category": string,"company_id": string,"created_at": string,"created_by": string | null,"id": string,"term": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"company_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"term": string
                  }
                  Update: {
                    "category"?: string,"company_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"term"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sensitive_terms_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sensitive_terms_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"storage_purge_queue": {
                  Row: {
                    "attempts": number,"bucket": string,"created_at": string,"name": string,"reason": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"bucket": string,"created_at"?: string,"name": string,"reason": string
                  }
                  Update: {
                    "attempts"?: number,"bucket"?: string,"created_at"?: string,"name"?: string,"reason"?: string
                  }
                  Relationships: [
                    
                  ]
                },"teams": {
                  Row: {
                    "company_id": string,"created_at": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"id"?: string,"name": string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    }
                  ]
                },"upload_tickets": {
                  Row: {
                    "bucket": string,"claimed_at": string | null,"confirmed_at": string | null,"content_type": string,"created_at": string,"filename": string,"id": string,"path": string,"size_bytes": number,"target_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": string,"claimed_at"?: string | null,"confirmed_at"?: string | null,"content_type": string,"created_at"?: string,"filename": string,"id"?: string,"path": string,"size_bytes": number,"target_id": string,"user_id": string
                  }
                  Update: {
                    "bucket"?: string,"claimed_at"?: string | null,"confirmed_at"?: string | null,"content_type"?: string,"created_at"?: string,"filename"?: string,"id"?: string,"path"?: string,"size_bytes"?: number,"target_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"usage_events": {
                  Row: {
                    "api_model_id": string | null,"auto_routed": boolean,"cached_input_tokens": number,"company_id": string,"conversation_id": string | null,"created_at": string,"credit_pool": string,"credits": number,"error_code": string | null,"estimated_cost_usd": number,"feature": string,"first_token_ms": number | null,"id": number,"input_tokens": number,"latency_ms": number | null,"message_id": string | null,"model_id": string | null,"output_tokens": number,"provider": Database["public"]['Enums']["ai_provider"] | null,"stages": Json | null,"status": string,"tokens_estimated": boolean,"user_id": string | null,"web_searches": number
                  }
                  ComputedFields: never
                  Insert: {
                    "api_model_id"?: string | null,"auto_routed"?: boolean,"cached_input_tokens"?: number,"company_id": string,"conversation_id"?: string | null,"created_at"?: string,"credit_pool"?: string,"credits"?: number,"error_code"?: string | null,"estimated_cost_usd"?: number,"feature": string,"first_token_ms"?: number | null,"id"?: never,"input_tokens"?: number,"latency_ms"?: number | null,"message_id"?: string | null,"model_id"?: string | null,"output_tokens"?: number,"provider"?: Database["public"]['Enums']["ai_provider"] | null,"stages"?: Json | null,"status": string,"tokens_estimated"?: boolean,"user_id"?: string | null,"web_searches"?: number
                  }
                  Update: {
                    "api_model_id"?: string | null,"auto_routed"?: boolean,"cached_input_tokens"?: number,"company_id"?: string,"conversation_id"?: string | null,"created_at"?: string,"credit_pool"?: string,"credits"?: number,"error_code"?: string | null,"estimated_cost_usd"?: number,"feature"?: string,"first_token_ms"?: number | null,"id"?: never,"input_tokens"?: number,"latency_ms"?: number | null,"message_id"?: string | null,"model_id"?: string | null,"output_tokens"?: number,"provider"?: Database["public"]['Enums']["ai_provider"] | null,"stages"?: Json | null,"status"?: string,"tokens_estimated"?: boolean,"user_id"?: string | null,"web_searches"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_events_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usage_events_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usage_events_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usage_events_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"workflow_approvals": {
                  Row: {
                    "approver_id": string,"company_id": string,"created_at": string,"decided_at": string | null,"decided_by": string | null,"expires_at": string,"id": string,"iteration": number,"message": string,"node_id": string,"preview": NonNullable<Json>,"run_id": string,"status": string,"workflow_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approver_id": string,"company_id": string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"expires_at": string,"id"?: string,"iteration"?: number,"message"?: string,"node_id": string,"preview"?: NonNullable<Json>,"run_id": string,"status"?: string,"workflow_id": string
                  }
                  Update: {
                    "approver_id"?: string,"company_id"?: string,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"expires_at"?: string,"id"?: string,"iteration"?: number,"message"?: string,"node_id"?: string,"preview"?: NonNullable<Json>,"run_id"?: string,"status"?: string,"workflow_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_approvals_approver_id_fkey"
      columns: ["approver_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_approvals_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_approvals_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_approvals_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "workflow_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_approvals_workflow_id_fkey"
      columns: ["workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["id"]
    }
                  ]
                },"workflow_run_steps": {
                  Row: {
                    "company_id": string,"duration_ms": number | null,"error_code": string | null,"finished_at": string | null,"id": string,"iteration": number,"node_id": string,"node_type": string,"output": Json | null,"run_id": string,"started_at": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"duration_ms"?: number | null,"error_code"?: string | null,"finished_at"?: string | null,"id"?: string,"iteration"?: number,"node_id": string,"node_type": string,"output"?: Json | null,"run_id": string,"started_at"?: string,"status": string
                  }
                  Update: {
                    "company_id"?: string,"duration_ms"?: number | null,"error_code"?: string | null,"finished_at"?: string | null,"id"?: string,"iteration"?: number,"node_id"?: string,"node_type"?: string,"output"?: Json | null,"run_id"?: string,"started_at"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_run_steps_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_run_steps_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "workflow_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"workflow_runs": {
                  Row: {
                    "attempt": number,"chain": (string)[],"company_id": string,"created_at": string,"credits_used": number,"error_code": string | null,"error_node": string | null,"finished_at": string | null,"graph": Json | null,"id": string,"idempotency_key": string | null,"input": NonNullable<Json>,"lease_until": string | null,"mode": string,"parent_run_id": string | null,"resume_at": string | null,"started_at": string | null,"status": string,"trigger": string,"triggered_by": string | null,"version_id": string | null,"workflow_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"chain"?: (string)[],"company_id": string,"created_at"?: string,"credits_used"?: number,"error_code"?: string | null,"error_node"?: string | null,"finished_at"?: string | null,"graph"?: Json | null,"id"?: string,"idempotency_key"?: string | null,"input"?: NonNullable<Json>,"lease_until"?: string | null,"mode": string,"parent_run_id"?: string | null,"resume_at"?: string | null,"started_at"?: string | null,"status"?: string,"trigger": string,"triggered_by"?: string | null,"version_id"?: string | null,"workflow_id": string
                  }
                  Update: {
                    "attempt"?: number,"chain"?: (string)[],"company_id"?: string,"created_at"?: string,"credits_used"?: number,"error_code"?: string | null,"error_node"?: string | null,"finished_at"?: string | null,"graph"?: Json | null,"id"?: string,"idempotency_key"?: string | null,"input"?: NonNullable<Json>,"lease_until"?: string | null,"mode"?: string,"parent_run_id"?: string | null,"resume_at"?: string | null,"started_at"?: string | null,"status"?: string,"trigger"?: string,"triggered_by"?: string | null,"version_id"?: string | null,"workflow_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_runs_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_runs_parent_run_id_fkey"
      columns: ["parent_run_id"]
isOneToOne: false
      referencedRelation: "workflow_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_runs_triggered_by_fkey"
      columns: ["triggered_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_runs_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "workflow_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_runs_workflow_id_fkey"
      columns: ["workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["id"]
    }
                  ]
                },"workflow_versions": {
                  Row: {
                    "company_id": string,"created_at": string,"created_by": string | null,"graph": NonNullable<Json>,"id": string,"version": number,"workflow_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_id": string,"created_at"?: string,"created_by"?: string | null,"graph": NonNullable<Json>,"id"?: string,"version": number,"workflow_id": string
                  }
                  Update: {
                    "company_id"?: string,"created_at"?: string,"created_by"?: string | null,"graph"?: NonNullable<Json>,"id"?: string,"version"?: number,"workflow_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflow_versions_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_versions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflow_versions_workflow_id_fkey"
      columns: ["workflow_id"]
isOneToOne: false
      referencedRelation: "workflows"
      referencedColumns: ["id"]
    }
                  ]
                },"workflows": {
                  Row: {
                    "active_version_id": string | null,"company_id": string,"conversation_id": string | null,"created_at": string,"description": string,"draft": NonNullable<Json>,"draft_revision": number,"id": string,"last_run_at": string | null,"name": string,"next_run_at": string | null,"owner_id": string,"scope": string,"status": string,"template_key": string | null,"trigger_state": NonNullable<Json>,"updated_at": string,"webhook_secret_hash": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active_version_id"?: string | null,"company_id": string,"conversation_id"?: string | null,"created_at"?: string,"description"?: string,"draft"?: NonNullable<Json>,"draft_revision"?: number,"id"?: string,"last_run_at"?: string | null,"name": string,"next_run_at"?: string | null,"owner_id"?: string,"scope"?: string,"status"?: string,"template_key"?: string | null,"trigger_state"?: NonNullable<Json>,"updated_at"?: string,"webhook_secret_hash"?: string | null
                  }
                  Update: {
                    "active_version_id"?: string | null,"company_id"?: string,"conversation_id"?: string | null,"created_at"?: string,"description"?: string,"draft"?: NonNullable<Json>,"draft_revision"?: number,"id"?: string,"last_run_at"?: string | null,"name"?: string,"next_run_at"?: string | null,"owner_id"?: string,"scope"?: string,"status"?: string,"template_key"?: string | null,"trigger_state"?: NonNullable<Json>,"updated_at"?: string,"webhook_secret_hash"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflows_active_version_id_fkey"
      columns: ["active_version_id"]
isOneToOne: false
      referencedRelation: "workflow_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflows_company_id_fkey"
      columns: ["company_id"]
isOneToOne: false
      referencedRelation: "companies"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "workflows_conversation_fk"
      columns: ["conversation_id","company_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","company_id"]
    },{
      foreignKeyName: "workflows_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_invitation":
{ Args: { "p_invitation"?: string,"p_token"?: string }; Returns: string
                           },
"add_conversation_participants":
{ Args: { "p_conversation": string,"p_from_seq"?: number,"p_role"?: string,"p_users": (string)[] }; Returns: undefined
                           },
"admin_delete_category":
{ Args: { "p_category": string,"p_company": string }; Returns: undefined
                           },
"admin_member_credits":
{ Args: { "p_company": string }; Returns: {
              "credits_used": number,"has_override": boolean,"personal_limit": number,"user_id": string
            }[]
                           },
"admin_save_category":
{ Args: { "p_category": string,"p_company": string,"p_description": string,"p_members": (string)[],"p_name": string }; Returns: string
                           },
"admin_set_agent_autonomy":
{ Args: { "p_agent": string,"p_company": string,"p_levels": Json }; Returns: undefined
                           },
"admin_set_agent_settings":
{ Args: { "p_agent": string,"p_company": string,"p_settings": Json }; Returns: undefined
                           },
"admin_set_ai_features":
{ Args: { "p_auto_client_memory"?: boolean,"p_company": string,"p_dictation_enabled"?: boolean,"p_image_generation"?: boolean,"p_model_fallback"?: boolean,"p_web_search"?: boolean }; Returns: undefined
                           },
"admin_set_default_user_quota":
{ Args: { "p_company": string,"p_credits": number }; Returns: undefined
                           },
"admin_set_member_quota":
{ Args: { "p_company": string,"p_credits": number,"p_user": string }; Returns: undefined
                           },
"admin_set_member_team":
{ Args: { "p_company": string,"p_team_name": string,"p_user": string }; Returns: undefined
                           },
"admin_set_space_grants":
{ Args: { "p_read": (string)[],"p_space": string,"p_write": (string)[] }; Returns: undefined
                           },
"admin_update_hide_settings":
{ Args: { "p_categories": (string)[],"p_company": string,"p_modes": (string)[] }; Returns: undefined
                           },
"admin_update_member":
{ Args: { "p_admin_scopes"?: (string)[],"p_company": string,"p_expertise"?: (string)[],"p_job_title"?: string,"p_role"?: Database["public"]['Enums']["company_role"],"p_status"?: Database["public"]['Enums']["member_status"],"p_team"?: string,"p_user": string }; Returns: undefined
                           },
"admin_update_model_settings":
{ Args: { "p_allowed": (string)[],"p_auto": boolean,"p_company": string,"p_default": string }; Returns: undefined
                           },
"app_availability":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"apply_memory_care":
{ Args: { "p_action": string,"p_new": string,"p_old": string,"p_why": string }; Returns: string
                           },
"assign_meeting_action":
{ Args: { "p_action": string,"p_owner": string }; Returns: undefined
                           },
"cancel_client_access_request":
{ Args: { "p_request": string }; Returns: undefined
                           },
"cancel_company_deletion":
{ Args: { "p_company": string }; Returns: undefined
                           },
"cancel_render_job":
{ Args: { "p_job": string }; Returns: undefined
                           },
"chat_page_data":
{ Args: { "p_company": string }; Returns: Json
                           },
"claim_memory_care":
{ Args: { "p_company": string,"p_space"?: string }; Returns: string
                           },
"claim_memory_job":
{ Args: { "p_job": string }; Returns: boolean
                           },
"claim_stale_documents":
{ Args: { "p_limit"?: number,"p_space"?: string,"p_stale_minutes"?: number }; Returns: {
              "attempts": number,"company_id": string,"id": string,"space_id": string,"storage_path": string,"uploaded_by": string
            }[]
                           },
"clear_user_password":
{ Args: { "p_user": string }; Returns: undefined
                           },
"client_permissions":
{ Args: { "p_client": string }; Returns: Json
                           },
"clients_list":
{ Args: { "p_archived"?: boolean,"p_company": string }; Returns: Json
                           },
"close_memory_gap":
{ Args: { "p_id": string,"p_space": string }; Returns: undefined
                           },
"company_deletion_grace_days":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"company_model_rules":
{ Args: { "p_company": string }; Returns: Json
                           },
"company_plan":
{ Args: { "p_company": string }; Returns: Json
                           },
"company_popular_apps":
{ Args: { "p_company": string }; Returns: {
              "agent_id": string,"uses": number
            }[]
                           },
"company_purge_due":
{ Args: { "p_limit"?: number }; Returns: {
              "id": string
            }[]
                           },
"company_purge_step":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"company_todo_reads":
{ Args: { "p_company": string,"p_credits": boolean,"p_seats": boolean,"p_tools": boolean }; Returns: Json
                           },
"company_usage_summary":
{ Args: { "p_company": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"confirm_memory_entry":
{ Args: { "p_entry": string }; Returns: undefined
                           },
"conversation_meeting":
{ Args: { "p_conversation": string }; Returns: {
              "meeting_id": string,"readable": boolean
            }[]
                           },
"conversation_older_messages":
{ Args: { "p_before": number,"p_conversation": string,"p_from"?: number }; Returns: number
                           },
"conversation_shared_spaces":
{ Args: { "p_conversation": string }; Returns: string[]
                           },
"conversation_summary_fingerprint":
{ Args: { "p_conversation": string,"p_from": number,"p_through": number }; Returns: string
                           },
"conversation_timeline":
{ Args: { "p_before"?: number,"p_conversation": string,"p_ids"?: (string)[],"p_limit"?: number }; Returns: Json
                           },
"correct_memory_entry":
{ Args: { "p_content": string,"p_entry": string,"p_title": string }; Returns: string
                           },
"create_company":
{ Args: { "p_default_locale"?: string,"p_description"?: string,"p_industry"?: string,"p_name": string,"p_size_range"?: string,"p_website"?: string }; Returns: string
                           },
"create_invitation":
{ Args: { "p_admin_scopes"?: (string)[],"p_company": string,"p_email": string,"p_expertise"?: (string)[],"p_job_title"?: string,"p_role"?: Database["public"]['Enums']["company_role"] }; Returns: {
              "invitation_id": string,"token": string
            }[]
                           },
"create_meeting":
{ Args: { "p_company": string,"p_locale"?: string,"p_media"?: Json,"p_source": string,"p_title": string }; Returns: string
                           },
"decide_client_access":
{ Args: { "p_approve": boolean,"p_days"?: number,"p_request": string }; Returns: undefined
                           },
"decide_integration_request":
{ Args: { "p_approve": boolean,"p_request": string }; Returns: {
              "changed": boolean,"provider": string,"status": string
            }[]
                           },
"decide_memory_conflict":
{ Args: { "p_choice": string,"p_suggestion": string }; Returns: string
                           },
"decide_memory_suggestion":
{ Args: { "p_approve": boolean,"p_content"?: string,"p_suggestion": string,"p_title"?: string }; Returns: string
                           },
"decide_tool":
{ Args: { "p_agent": string,"p_approve": boolean }; Returns: undefined
                           },
"decide_workflow_approval":
{ Args: { "p_approval": string,"p_approve": boolean }; Returns: {
              "changed": boolean,"run_id": string,"status": string
            }[]
                           },
"delete_client":
{ Args: { "p_client": string,"p_confirm_name": string }; Returns: (string)[]
                           },
"delete_meeting":
{ Args: { "p_meeting": string }; Returns: string
                           },
"delete_tool":
{ Args: { "p_agent": string }; Returns: undefined
                           },
"enqueue_memory_job":
{ Args: { "p_message": string }; Returns: string
                           },
"enqueue_render_job":
{ Args: { "p_duration": number,"p_formats": (string)[],"p_input": Json,"p_kind": string,"p_message": string }; Returns: string
                           },
"erase_my_account":
{ Args: { "p_confirm_email": string }; Returns: Json
                           },
"fail_data_export":
{ Args: { "p_code": string,"p_export": string }; Returns: undefined
                           },
"finish_data_export":
{ Args: { "p_export": string,"p_files": Json,"p_size": number }; Returns: string
                           },
"finish_meeting":
{ Args: { "p_meeting": string }; Returns: string
                           },
"finish_memory_care":
{ Args: { "p_gaps"?: Json,"p_ok": boolean,"p_space": string }; Returns: undefined
                           },
"finish_memory_job":
{ Args: { "p_confirmed"?: number,"p_entries"?: (string)[],"p_error"?: string,"p_job": string,"p_learned"?: number,"p_private"?: number,"p_proposed"?: number,"p_status": string,"p_superseded"?: number }; Returns: undefined
                           },
"flag_memory_pair":
{ Args: { "p_a": string,"p_b": string,"p_kind": string }; Returns: boolean
                           },
"forget_memory_job":
{ Args: { "p_job": string }; Returns: number
                           },
"has_imported":
{ Args: { "p_company": string }; Returns: boolean
                           },
"hide_assign_placeholders":
{ Args: { "p_conversation": string,"p_items"?: Json }; Returns: {
              "category": string,"placeholder": string,"value_ciphertext": string,"value_hash": string
            }[]
                           },
"hide_settings":
{ Args: { "p_company": string }; Returns: Json
                           },
"history_unreadable_sources":
{ Args: { "p_conversation": string,"p_from_seq": number,"p_users": (string)[] }; Returns: {
              "client_name": string,"kind": Database["public"]['Enums']["memory_kind"],"owner_name": string,"space_id": string,"user_id": string
            }[]
                           },
"home_attention":
{ Args: { "p_company": string,"p_credits": boolean,"p_plugin_requests": boolean,"p_seats": boolean,"p_tools": boolean }; Returns: Json
                           },
"home_continue":
{ Args: { "p_company": string,"p_conversations": (string)[] }; Returns: Json
                           },
"home_setup":
{ Args: { "p_checklist": boolean,"p_company": string }; Returns: Json
                           },
"home_today":
{ Args: { "p_company": string,"p_word"?: string }; Returns: Json
                           },
"integration_claim_refresh":
{ Args: { "p_connection": string,"p_seconds"?: number }; Returns: boolean
                           },
"integration_release_refresh":
{ Args: { "p_connection": string }; Returns: undefined
                           },
"leave_conversation":
{ Args: { "p_conversation": string }; Returns: undefined
                           },
"lifecycle_abandoned_meeting_uploads":
{ Args: { "p_hours"?: number,"p_limit"?: number }; Returns: number
                           },
"lifecycle_data_exports":
{ Args: { "p_limit"?: number,"p_stale_minutes"?: number }; Returns: number
                           },
"lifecycle_orphan_meeting_files":
{ Args: { "p_limit"?: number }; Returns: {
              "name": string
            }[]
                           },
"lifecycle_purge_import_proposals":
{ Args: { "p_days": number,"p_limit"?: number }; Returns: number
                           },
"lifecycle_purge_oauth_states":
{ Args: { "p_limit"?: number,"p_minutes": number }; Returns: number
                           },
"lifecycle_stop_interrupted_answers":
{ Args: { "p_limit"?: number,"p_minutes": number }; Returns: number
                           },
"link_meeting":
{ Args: { "p_client": string,"p_meeting": string,"p_project": string }; Returns: undefined
                           },
"log_meeting_view":
{ Args: { "p_meeting": string }; Returns: boolean
                           },
"mark_password_set":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"match_meeting_segments":
{ Args: { "p_keywords": string,"p_limit"?: number,"p_meeting": string }; Returns: {
              "approximate": boolean,"content": string,"end_ms": number,"id": string,"idx": number,"part_seq": number,"rank": number,"start_ms": number
            }[]
                           },
"match_memory":
{ Args: { "p_embedding"?: string,"p_embedding_model"?: string,"p_keywords": string,"p_limit"?: number,"p_min_similarity"?: number,"p_prefix"?: boolean,"p_space_ids": (string)[] }; Returns: {
              "char_end": number,"char_start": number,"confidence": number,"content": string,"document_id": string,"fresh_at": string,"id": string,"kind": string,"meaning_rank": number,"origin": string,"page": number,"score": number,"similarity": number,"source_date": string,"source_type": string,"space_id": string,"subject_key": string,"title": string,"valid_until": string,"words_rank": number
            }[]
                           },
"meeting_actions_of_mine":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"meeting_add_part":
{ Args: { "p_duration_ms": number,"p_meeting": string,"p_mime": string,"p_path": string,"p_seq": number,"p_size": number }; Returns: boolean
                           },
"meeting_assignees":
{ Args: { "p_meeting": string }; Returns: {
              "name": string,"user_id": string
            }[]
                           },
"meeting_claim_parts":
{ Args: { "p_lease_seconds"?: number,"p_limit"?: number,"p_meeting": string }; Returns: {
              "attempts": number,
"claimed_at": string | null,
"company_id": string,
"created_at": string,
"duration_ms": number,
"error_code": string | null,
"id": string,
"meeting_id": string,
"mime_type": string,
"seq": number,
"size_bytes": number,
"storage_path": string,
"transcribed_at": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "meeting_parts"
        isOneToOne: false
        isSetofReturn: true
      } },
"meeting_claim_work":
{ Args: { "p_lease_seconds"?: number,"p_limit"?: number,"p_meeting"?: string }; Returns: {
              "company_id": string,"created_by": string,"id": string,"status": string
            }[]
                           },
"meeting_import_media":
{ Args: { "p_direct": boolean,"p_duration_ms": number,"p_meeting": string,"p_mime": string,"p_path": string,"p_size": number }; Returns: string
                           },
"meeting_import_transcript":
{ Args: { "p_duration_ms"?: number,"p_meeting": string,"p_segments": Json }; Returns: number
                           },
"meeting_media_claim":
{ Args: { "p_worker": string }; Returns: {
              "attempts": number,"company_id": string,"id": string,"source_path": string
            }[]
                           },
"meeting_media_done":
{ Args: { "p_meeting": string,"p_parts": Json,"p_worker": string }; Returns: number
                           },
"meeting_media_failed":
{ Args: { "p_error": string,"p_meeting": string,"p_retry": boolean,"p_worker": string }; Returns: undefined
                           },
"meeting_save_report":
{ Args: { "p_meeting": string,"p_model": string,"p_report": Json }; Returns: {
              "first": boolean,"saved": boolean
            }[]
                           },
"meetings_list":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"memory_close_flags":
{ Args: { "p_limit"?: number }; Returns: number
                           },
"memory_control_center":
{ Args: { "p_company": string,"p_limit"?: number,"p_model"?: string,"p_stale"?: Json }; Returns: Json
                           },
"memory_decisions_waiting":
{ Args: { "p_company": string }; Returns: Json
                           },
"memory_expire_due":
{ Args: { "p_limit"?: number }; Returns: number
                           },
"memory_flag_candidates":
{ Args: { "p_company"?: string,"p_limit"?: number,"p_min_similarity"?: number }; Returns: {
              "a_attributes": Json,"a_content": string,"a_id": string,"a_key": string,"a_kind": string,"a_title": string,"b_attributes": Json,"b_content": string,"b_id": string,"b_key": string,"b_kind": string,"b_title": string,"company_id": string,"similarity": number,"space_id": string
            }[]
                           },
"memory_maintenance_claim":
{ Args: { "p_minutes"?: number,"p_name": string }; Returns: boolean
                           },
"memory_maintenance_finish":
{ Args: { "p_detail": Json,"p_name": string,"p_pause_minutes"?: number }; Returns: undefined
                           },
"memory_owner_names":
{ Args: { "p_clients": (string)[],"p_projects": (string)[],"p_teams": (string)[] }; Returns: Json
                           },
"memory_reindex_candidates":
{ Args: { "p_company"?: string,"p_limit"?: number,"p_model": string,"p_provider": Database["public"]['Enums']["ai_provider"] }; Returns: {
              "body": string,"charged_to": string,"company_id": string,"document_id": string,"id": string,"item": string,"version": string
            }[]
                           },
"memory_reindex_store":
{ Args: { "p_items": Json,"p_model": string }; Returns: number
                           },
"memory_todos_for":
{ Args: { "p_company": string,"p_limit"?: number,"p_word"?: string }; Returns: Json
                           },
"model_health_snapshot":
{ Args: { "p_minutes"?: number }; Returns: Json
                           },
"my_connection_problems":
{ Args: { "p_company": string }; Returns: Json
                           },
"my_failed_documents":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"my_memberships":
{ Args: Record<PropertyKey, never>; Returns: {
              "admin_scopes": (string)[],"company_id": string,"company_name": string,"company_status": Database["public"]['Enums']["company_status"],"deletion_due_at": string,"member_status": Database["public"]['Enums']["member_status"],"onboarding_completed_at": string,"role": Database["public"]['Enums']["company_role"]
            }[]
                           },
"my_memory_spaces":
{ Args: { "p_company": string }; Returns: {
              "blocked_providers": (Database["public"]['Enums']["ai_provider"])[],"can_write": boolean,"client_id": string,"document_count": number,"entry_count": number,"kind": Database["public"]['Enums']["memory_kind"],"project_client_id": string,"project_id": string,"space_id": string,"team_id": string
            }[]
                           },
"my_pending_invitations":
{ Args: Record<PropertyKey, never>; Returns: {
              "company_id": string,"company_name": string,"expires_at": string,"invitation_id": string,"invited_by_name": string,"role": Database["public"]['Enums']["company_role"]
            }[]
                           },
"my_pending_plugin_actions":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"my_quota_status":
{ Args: { "p_company": string }; Returns: {
              "company_limit": number,"company_used": number,"period_start": string,"user_limit": number,"user_used": number
            }[]
                           },
"my_recent_documents":
{ Args: { "p_company": string,"p_limit"?: number }; Returns: Json
                           },
"my_session_context":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_video_credits":
{ Args: { "p_company": string }; Returns: {
              "video_limit": number,"video_reserved": number,"video_used": number
            }[]
                           },
"my_workflow_problem_runs":
{ Args: { "p_company": string }; Returns: Json
                           },
"pending_memory_jobs":
{ Args: { "p_except_conversation"?: string,"p_spaces": (string)[] }; Returns: number
                           },
"platform_add_admin":
{ Args: { "p_email": string }; Returns: string
                           },
"platform_companies_page":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_query"?: string }; Returns: {
              "active_seats": number,"created_at": string,"deletion_due_at": string,"id": string,"name": string,"owner_email": string,"pending_invitations": number,"plan_id": string,"plan_name": string,"seat_limit": number,"status": Database["public"]['Enums']["company_status"],"total": number
            }[]
                           },
"platform_company_credits":
{ Args: Record<PropertyKey, never>; Returns: {
              "company_id": string,"credit_limit": number,"credits_used": number,"estimated_cost_usd": number,"granted": number,"requests": number
            }[]
                           },
"platform_company_credits_of":
{ Args: { "p_companies": (string)[] }; Returns: {
              "company_id": string,"credit_limit": number,"credits_used": number,"estimated_cost_usd": number,"granted": number,"requests": number
            }[]
                           },
"platform_company_usage":
{ Args: { "p_company": string,"p_from": string,"p_to": string }; Returns: Json
                           },
"platform_company_video_credits":
{ Args: Record<PropertyKey, never>; Returns: {
              "company_id": string,"renders": number,"video_limit": number,"video_reserved": number,"video_used": number
            }[]
                           },
"platform_create_company":
{ Args: { "p_name": string,"p_owner_email": string,"p_plan": string }; Returns: {
              "company_id": string,"invitation_id": string,"token": string
            }[]
                           },
"platform_create_fix_request":
{ Args: { "p_request": string }; Returns: string
                           },
"platform_dashboard":
{ Args: { "p_tz"?: string }; Returns: Json
                           },
"platform_delete_app":
{ Args: { "p_id": string }; Returns: undefined
                           },
"platform_grant_credits":
{ Args: { "p_company": string,"p_credits": number,"p_note"?: string,"p_pool"?: string }; Returns: undefined
                           },
"platform_list_companies":
{ Args: Record<PropertyKey, never>; Returns: {
              "active_seats": number,"created_at": string,"deletion_due_at": string,"id": string,"name": string,"owner_email": string,"pending_invitations": number,"plan_id": string,"plan_name": string,"seat_limit": number,"status": Database["public"]['Enums']["company_status"]
            }[]
                           },
"platform_log_provider_test":
{ Args: { "p_code": string,"p_latency_ms": number,"p_ok": boolean,"p_provider": string }; Returns: undefined
                           },
"platform_log_release_event":
{ Args: { "p_action": string,"p_target": string,"p_version": string }; Returns: undefined
                           },
"platform_operations_health":
{ Args: { "p_hours"?: number }; Returns: Json
                           },
"platform_provider_health":
{ Args: { "p_hours"?: number }; Returns: Json
                           },
"platform_remove_admin":
{ Args: { "p_email"?: string,"p_user"?: string }; Returns: undefined
                           },
"platform_save_app":
{ Args: { "p_department": string,"p_description": string,"p_enabled": boolean,"p_fields": Json,"p_id": string,"p_instructions": string,"p_memory_scope": string,"p_name": string,"p_output_format": string,"p_tools": (string)[] }; Returns: string
                           },
"platform_seed_demo_company":
{ Args: { "p_member": string,"p_owner": string }; Returns: string
                           },
"platform_set_agent_run_rate":
{ Args: { "p_credits": number }; Returns: undefined
                           },
"platform_set_app_switches":
{ Args: { "p_app_review"?: boolean,"p_video"?: boolean }; Returns: undefined
                           },
"platform_set_avatar_rate":
{ Args: { "p_cost_usd": number,"p_credits": number }; Returns: undefined
                           },
"platform_set_deletion_grace":
{ Args: { "p_days": number }; Returns: undefined
                           },
"platform_set_dictation_rate":
{ Args: { "p_cost_usd": number,"p_credits": number }; Returns: undefined
                           },
"platform_set_exchange_rate":
{ Args: { "p_usd_to_eur": number }; Returns: undefined
                           },
"platform_set_image_rate":
{ Args: { "p_cost_usd": number,"p_credits": number }; Returns: undefined
                           },
"platform_set_open_signup":
{ Args: { "p_open": boolean }; Returns: undefined
                           },
"platform_set_render_rate":
{ Args: { "p_credits_per_second": number,"p_kind": string }; Returns: undefined
                           },
"platform_set_research_rate":
{ Args: { "p_credits": number }; Returns: undefined
                           },
"platform_set_web_search_rate":
{ Args: { "p_cost_usd": number,"p_credits": number }; Returns: undefined
                           },
"platform_team":
{ Args: Record<PropertyKey, never>; Returns: {
              "added_at": string,"email": string,"full_name": string,"in_company": boolean,"user_id": string
            }[]
                           },
"platform_update_company":
{ Args: { "p_company": string,"p_plan"?: string,"p_status"?: Database["public"]['Enums']["company_status"] }; Returns: undefined
                           },
"platform_usage_overview":
{ Args: { "p_from": string,"p_to": string }; Returns: {
              "company_id": string,"created_at": string,"credits": number,"errors": number,"estimated_cost_usd": number,"name": string,"plan_name": string,"price_currency": string,"price_per_seat": number,"renders": number,"requests": number,"seats_active": number,"status": string,"video_credits": number
            }[]
                           },
"plugin_requests_pending":
{ Args: { "p_company": string }; Returns: number
                           },
"recent_artifact_messages":
{ Args: { "p_conversations": (string)[],"p_limit"?: number }; Returns: Json
                           },
"record_sign_in":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"remove_conversation_participant":
{ Args: { "p_conversation": string,"p_user": string }; Returns: undefined
                           },
"rename_meeting":
{ Args: { "p_meeting": string,"p_title": string }; Returns: undefined
                           },
"rename_meeting_speaker":
{ Args: { "p_from": string,"p_meeting": string,"p_to": string }; Returns: number
                           },
"render_claim_job":
{ Args: { "p_worker": string }; Returns: Json
                           },
"render_job_failed":
{ Args: { "p_error": string,"p_job": string,"p_retry": boolean,"p_worker": string }; Returns: undefined
                           },
"render_job_progress":
{ Args: { "p_job": string,"p_progress": number,"p_stage": string,"p_worker": string }; Returns: boolean
                           },
"render_job_succeeded":
{ Args: { "p_job": string,"p_outputs": Json,"p_seconds": number,"p_worker": string }; Returns: undefined
                           },
"request_client_access":
{ Args: { "p_client": string,"p_days"?: number,"p_reason"?: string }; Returns: undefined
                           },
"request_data_export":
{ Args: { "p_company": string,"p_kind": string }; Returns: string
                           },
"request_integration":
{ Args: { "p_company": string,"p_provider": string }; Returns: string
                           },
"resolve_memory_flag":
{ Args: { "p_flag": string,"p_keep"?: string }; Returns: undefined
                           },
"retry_meeting":
{ Args: { "p_meeting": string }; Returns: string
                           },
"revoke_invitation":
{ Args: { "p_invitation": string }; Returns: undefined
                           },
"rewind_conversation":
{ Args: { "p_message": string }; Returns: number
                           },
"save_conversation_summary":
{ Args: { "p_content": string,"p_conversation": string,"p_count": number,"p_fingerprint": string,"p_from": number,"p_model": string,"p_through": number }; Returns: boolean
                           },
"save_meeting_output":
{ Args: { "p_content": Json,"p_edited"?: boolean,"p_kind": string,"p_meetings": (string)[],"p_model"?: string,"p_simulated"?: boolean }; Returns: string
                           },
"save_tool":
{ Args: { "p_company": string,"p_id": string,"p_source_conversation"?: string,"p_tool": Json,"p_visibility": string }; Returns: string
                           },
"schedule_company_deletion":
{ Args: { "p_company": string,"p_confirm_name": string }; Returns: string
                           },
"search_conversations":
{ Args: { "p_company": string,"p_limit"?: number,"p_query": string }; Returns: {
              "client_id": string,"conversation_id": string,"matched_at": string,"snippet": string,"title": string
            }[]
                           },
"set_auto_title":
{ Args: { "p_conversation": string,"p_title": string }; Returns: boolean
                           },
"set_conversation_archived":
{ Args: { "p_archived": boolean,"p_conversation": string }; Returns: undefined
                           },
"set_conversation_pinned":
{ Args: { "p_conversation": string,"p_pinned": boolean }; Returns: undefined
                           },
"set_meeting_action_done":
{ Args: { "p_action": string,"p_done": boolean }; Returns: undefined
                           },
"set_meeting_speaker":
{ Args: { "p_meeting": string,"p_segments": (string)[],"p_speaker": string }; Returns: number
                           },
"set_meeting_type":
{ Args: { "p_meeting": string,"p_type": string }; Returns: string
                           },
"set_memory_entry_expired":
{ Args: { "p_entry": string,"p_expired": boolean }; Returns: undefined
                           },
"set_memory_provider_policy":
{ Args: { "p_blocked": (Database["public"]['Enums']["ai_provider"])[],"p_space": string }; Returns: undefined
                           },
"set_message_learning":
{ Args: { "p_learn": boolean,"p_message": string }; Returns: undefined
                           },
"set_participant_role":
{ Args: { "p_conversation": string,"p_role": string,"p_user": string }; Returns: undefined
                           },
"set_tool_roles":
{ Args: { "p_agent": string,"p_roles": (Database["public"]['Enums']["company_role"])[] }; Returns: undefined
                           },
"share_conversation_history":
{ Args: { "p_conversation": string,"p_from_seq": number,"p_user": string }; Returns: undefined
                           },
"share_meeting":
{ Args: { "p_meeting": string,"p_users": (string)[] }; Returns: number
                           },
"signup_open":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"studio_document_mentions":
{ Args: { "p_document": string }; Returns: {
              "id": string,"title": string
            }[]
                           },
"studio_search_documents":
{ Args: { "p_limit"?: number,"p_query": string }; Returns: {
              "body": string,"category_id": string,"id": string,"score": number,"title": string
            }[]
                           },
"supersede_memory_entry":
{ Args: { "p_new": string,"p_old": string }; Returns: undefined
                           },
"take_rate_limit":
{ Args: { "p_bucket": string,"p_max": number,"p_window_seconds": number }; Returns: {
              "allowed": boolean,"first_refusal": boolean,"retry_after": number
            }[]
                           },
"transfer_client":
{ Args: { "p_ai_generated": boolean,"p_client": string,"p_sections": Json,"p_to": string }; Returns: string
                           },
"transfer_conversation":
{ Args: { "p_ai_generated": boolean,"p_conversation": string,"p_sections": Json,"p_to": string }; Returns: Json
                           },
"undo_memory_care":
{ Args: { "p_id": string }; Returns: undefined
                           },
"update_my_member_card":
{ Args: { "p_company": string,"p_expertise": (string)[],"p_job_title": string,"p_opt_out": boolean }; Returns: undefined
                           },
"workflow_add_memory_entry":
{ Args: { "p_company": string,"p_content": string,"p_run": string,"p_space": string,"p_title": string,"p_user": string,"p_workflow": string }; Returns: string
                           },
"workflow_approvals_pending":
{ Args: { "p_company": string }; Returns: Json
                           },
"workflow_match_memory":
{ Args: { "p_company": string,"p_embedding"?: string,"p_embedding_model"?: string,"p_keywords": string,"p_limit"?: number,"p_user": string }; Returns: {
              "blocked_providers": (string)[],"content": string,"source_date": string,"space_id": string,"title": string
            }[]
                           },
"workflow_member_spaces":
{ Args: { "p_company": string,"p_user": string,"p_write": boolean }; Returns: string[]
                           },
"workflow_post_message":
{ Args: { "p_company": string,"p_content": string,"p_conversation": string,"p_masked": string,"p_model": string,"p_private": boolean,"p_run": string,"p_test": boolean,"p_user": string,"p_workflow": string }; Returns: string
                           },
"workflow_post_target":
{ Args: { "p_company": string,"p_conversation": string,"p_user": string }; Returns: {
              "allowed": boolean,"others": number
            }[]
                           },
"workflow_quota_status":
{ Args: { "p_company": string,"p_user": string }; Returns: {
              "company_limit": number,"company_used": number,"period_start": string,"user_limit": number,"user_used": number
            }[]
                           }
          }
          Enums: {
            "ai_provider": "openai"|"anthropic"|"google","client_visibility": "open"|"restricted","company_role": "owner"|"admin"|"member"|"manager","company_status": "active"|"suspended","member_status": "active"|"deactivated","memory_kind": "company"|"client"|"team"|"project","model_tier": "fast"|"balanced"|"advanced"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "ai_provider": ["openai", "anthropic", "google"],"client_visibility": ["open", "restricted"],"company_role": ["owner", "admin", "member", "manager"],"company_status": ["active", "suspended"],"member_status": ["active", "deactivated"],"memory_kind": ["company", "client", "team", "project"],"model_tier": ["fast", "balanced", "advanced"]
          }
        }
} as const
