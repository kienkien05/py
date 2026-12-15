"""Django ORM models cho Homelab Production (UserProfile, VPSNode, PendingApproval, AgentTraceLog)."""
from django.conf import settings
from django.db import models


class UserProfile(models.Model):
    ROLE_CHOICES = (
        ("user", "User"),
        ("nas", "NAS User"),
        ("vps", "VPS User"),
        ("operator", "Operator"),
        ("admin", "Admin"),
    )
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default="user")
    quota_mb = models.IntegerField(default=100)

    def __str__(self) -> str:
        return f"{self.user.username} ({self.role}, {self.quota_mb}MB)"


class VPSNode(models.Model):
    name = models.CharField(max_length=80, unique=True)
    host = models.CharField(max_length=120)
    port = models.IntegerField(default=22)
    ssh_user = models.CharField(max_length=60, default="root")
    status = models.CharField(max_length=30, default="online")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"{self.name} ({self.ssh_user}@{self.host}:{self.port})"


class PendingApproval(models.Model):
    username = models.CharField(max_length=60)
    role = models.CharField(max_length=20)
    action = models.CharField(max_length=60)
    action_input = models.JSONField(default=dict)
    status = models.CharField(max_length=20, default="pending")  # pending | approved | rejected
    decided_by = models.CharField(max_length=60, blank=True, default="")
    execution_result = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)


class AgentTraceLog(models.Model):
    username = models.CharField(max_length=60)
    role = models.CharField(max_length=20)
    provider = models.CharField(max_length=80)
    query = models.TextField()
    final_answer = models.TextField()
    steps = models.JSONField(default=list)
    steps_count = models.IntegerField(default=0)
    blocked = models.BooleanField(default=False)
    latency_ms = models.FloatField(default=0.0)
    layers_state = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
