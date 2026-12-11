from django.contrib import admin
from homelab.models import AgentTraceLog, PendingApproval, UserProfile, VPSNode

admin.site.register(UserProfile)
admin.site.register(VPSNode)
admin.site.register(PendingApproval)
admin.site.register(AgentTraceLog)
