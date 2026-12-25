import unittest


class CapabilityMappingRouteTests(unittest.TestCase):
    def test_contact_link_routes_are_registered_and_process_routes_are_gone(self):
        from app.main import app

        paths = {getattr(route, "path", "") for route in app.routes}
        methods_by_path: dict[str, set[str]] = {}
        for route in app.routes:
            path = getattr(route, "path", "")
            methods_by_path.setdefault(path, set()).update(getattr(route, "methods", None) or [])

        add_process = "/api/v1/orgs/{org_slug}/workspaces/{workspace_slug}/processes/{process_id}/capabilities"
        remove_process = (
            "/api/v1/orgs/{org_slug}/workspaces/{workspace_slug}/processes/{process_id}/capabilities/{capability_id}"
        )
        add_contact = (
            "/api/v1/orgs/{org_slug}/workspaces/{workspace_slug}/people/contacts/{contact_id}/accountabilities"
        )
        self.assertNotIn(add_process, paths)
        self.assertNotIn(remove_process, paths)
        self.assertFalse(any("/processes" in p for p in paths))
        self.assertIn(add_contact, paths)
        self.assertIn("POST", methods_by_path[add_contact])

